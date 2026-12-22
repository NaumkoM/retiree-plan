import { describe, it, expect } from 'vitest';
import { runCashFlowProjection } from '../src/projection/cash-flow';
import { buildProjectionPayload, knownCostBasis } from '../src/projection/household-input';

describe('buildProjectionPayload', () => {
  it('builds member share timeline from account attribution history', () => {
    const currentYear = new Date().getFullYear();
    const payload = buildProjectionPayload(
      {
        members: [
          {
            id: 'm1',
            name: 'David',
            province: 'ON',
            dateOfBirth: '1970-01-01',
            incomeSources: [],
          },
          {
            id: 'm2',
            name: 'Sarah',
            province: 'ON',
            dateOfBirth: '1972-01-01',
            incomeSources: [],
          },
        ],
        accounts: [
          {
            id: 'a1',
            type: 'NON_REG',
            balance: 100_000,
            annualContribution: 0,
            taxAttributionHistory: [
              {
                effectiveYear: currentYear,
                mode: 'JOINT_PERCENTAGE',
                primaryMemberId: 'm1',
                secondaryMemberId: 'm2',
                primaryPercentage: 0.7,
                secondaryPercentage: 0.3,
              },
            ],
          },
          {
            id: 'a2',
            type: 'RRSP',
            balance: 50_000,
            annualContribution: 0,
            taxAttributionHistory: [
              {
                effectiveYear: currentYear,
                mode: 'SINGLE_MEMBER',
                primaryMemberId: 'm2',
              },
            ],
          },
        ],
      },
      {
        lifeExpectancy: 90,
        retirementAge: 65,
        annualExpenses: 60_000,
      },
    ) as any;

    expect(payload).toBeTruthy();
    expect(Array.isArray(payload.members)).toBe(true);
    expect(payload.memberTypeShareTimeline.length).toBeGreaterThan(0);

    const rowsForYear = payload.memberTypeShareTimeline.filter((r: any) => r.effectiveYear === currentYear);
    const rowM1 = rowsForYear.find((r: any) => r.memberId === 'm1');
    const rowM2 = rowsForYear.find((r: any) => r.memberId === 'm2');

    expect(rowM1).toBeTruthy();
    expect(rowM2).toBeTruthy();

    expect(rowM1.nonRegShare).toBeCloseTo(0.7, 6);
    expect(rowM2.nonRegShare).toBeCloseTo(0.3, 6);
    expect(rowM1.rrspShare).toBeCloseTo(0, 6);
    expect(rowM2.rrspShare).toBeCloseTo(1, 6);
  });

  it('counts locked-in and pension savings with RRSP savings', () => {
    const payload = buildProjectionPayload(
      {
        members: [{ id: 'm1', name: 'Alex', province: 'ON', dateOfBirth: '1975-01-01', incomeSources: [] }],
        accounts: [
          { id: 'r', type: 'RRSP', balance: 10_000, annualContribution: 1_000 },
          { id: 'l', type: 'LIRA', balance: 20_000 },
          { id: 'p', type: 'PENSION', balance: 30_000, annualContribution: 4_000 },
          { id: 'e', type: 'RESP', balance: 40_000 },
          { id: 'c', type: 'CASH', balance: 5_000 },
        ],
      },
      { lifeExpectancy: 90, retirementAge: 65, annualExpenses: 60_000 },
    ) as any;

    expect(payload.rrspBalance).toBe(60_000);
    expect(payload.rrspContribution).toBe(5_000);
    expect(payload.cashBalance).toBe(5_000);
    const row = payload.memberTypeShareTimeline.find((r: any) => r.memberId === 'm1');
    expect(row.rrspShare).toBeCloseTo(1, 6);
  });
});

describe('non-registered cost and contributions', () => {
  const household = (accounts: object[]) => ({
    members: [{ id: 'm1', name: 'A', province: 'ON', dateOfBirth: '1980-01-01', incomeSources: [
      { type: 'Employment', annualAmount: 120_000 },
    ] }],
    accounts,
  });
  const nonReg = { id: 'a', type: 'NON_REG', balance: 100_000, annualContribution: 0 };

  it('sends the recorded cost and counts an account without one as having no gain', () => {
    const payload = buildProjectionPayload(household([
      { ...nonReg, costBasis: 60_000 }, { ...nonReg, id: 'b', balance: 5_000, costBasis: null },
    ]), {})!;
    expect(payload.nonRegInitialAcb).toBe(65_000);
    expect(buildProjectionPayload(household([nonReg]), {})!.nonRegInitialAcb).toBeUndefined();
    expect(knownCostBasis([])).toBeUndefined();
  });

  it('taxes the dividends and interest recorded on non-registered accounts', () => {
    const accounts = [
      { ...nonReg, annualInvestmentIncome: 2_000 }, { ...nonReg, id: 'b', annualInvestmentIncome: null },
      { ...nonReg, id: 'c', type: 'TFSA', annualInvestmentIncome: 9_000 },
    ];
    const yieldWith = (params: object, list: object[] = accounts) =>
      buildProjectionPayload(household(list), params)!.nonRegIncomeYield;
    expect(yieldWith({})).toBe(0.01);
    expect(yieldWith({ nonRegIncomeYield: 0.03 })).toBe(0.03);
    expect(yieldWith({ nonRegIncomeYield: 0 })).toBeUndefined();
    expect(yieldWith({ nonRegTaxDragRate: 0.1 })).toBeUndefined();
    expect(yieldWith({}, [nonReg])).toBeUndefined();
  });

  it('sends the withdrawal order only for the custom strategy', () => {
    const withdrawalOrder = ['TFSA', 'RRSP', 'NON_REG'];
    const order = (withdrawalStrategy: string) =>
      buildProjectionPayload(household([nonReg]), { withdrawalStrategy, withdrawalOrder })!.withdrawalOrder;
    expect(order('custom')).toEqual(withdrawalOrder);
    expect(order('oas-optimized')).toBeUndefined();
  });

  it('invests the yearly contribution, never more than the year leaves over', () => {
    const run = (annualContribution: number) => runCashFlowProjection(buildProjectionPayload(
      household([{ ...nonReg, annualContribution }]), { annualExpenses: 50_000, inflationRate: 0 },
    )!)[0];
    const some = run(10_000);
    expect(some.surplusToNonReg).toBe(10_000);
    expect(some.surplusToCash).toBeCloseTo(some.netCashFlow - 10_000, 1);
    expect(some.nonRegAcb).toBeCloseTo(110_000, 1);
    const tooMuch = run(500_000);
    expect(tooMuch.surplusToNonReg).toBeCloseTo(tooMuch.netCashFlow, 1);
    expect(tooMuch.surplusToCash).toBeCloseTo(0, 1);
  });

  it('stops investing at retirement', () => {
    const rows = runCashFlowProjection(buildProjectionPayload(
      household([{ ...nonReg, annualContribution: 10_000 }]), { annualExpenses: 1_000, retirementAge: 65 },
    )!);
    expect(rows.find((r) => r.age === 65)!.surplusToNonReg).toBe(0);
  });
});
