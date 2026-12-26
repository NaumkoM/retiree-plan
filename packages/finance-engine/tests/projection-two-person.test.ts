import { describe, it, expect } from 'vitest';
import { prepareProjection, runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { taxMembersWithPensionSplitting } from '../src/projection/household-tax.js';
import { calculateCppBenefit } from '../src/benefits/government.js';

const couple = (overrides: Partial<CashFlowInput> = {}): CashFlowInput => ({
  currentAge: 60,
  endAge: 90,
  province: 'ON',
  employmentIncome: 0,
  retirementAge: 65,
  annualExpenses: 90_000,
  inflationRate: 0,
  nominalReturnRate: 0.04,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 1_200_000,
  tfsaBalance: 200_000,
  nonRegBalance: 300_000,
  members: [
    { id: 'a', name: 'A', province: 'ON', currentAge: 60, cppMonthlyAt65: 1_300 },
    { id: 'b', name: 'B', province: 'ON', currentAge: 57, cppMonthlyAt65: 900 },
  ],
  memberIncomeSources: [
    { memberId: 'a', type: 'Employment', annualAmount: 120_000 },
    { memberId: 'b', type: 'Employment', annualAmount: 80_000 },
  ],
  ...overrides,
});

const at = (rows: ReturnType<typeof runCashFlowProjection>, age: number) => rows.find((r) => r.age === age)!;
const member = (row: any, id: string) => row.memberBreakdown.find((m: any) => m.memberId === id);

describe('calculateCppBenefit with a personal estimate', () => {
  it('uses the estimate at 65 and adjusts it for start age', () => {
    expect(calculateCppBenefit({ startAge: 65, monthlyAt65: 1_000 })).toBe(12_000);
    expect(calculateCppBenefit({ startAge: 70, monthlyAt65: 1_000 })).toBeCloseTo(12_000 * 1.42, 2);
    expect(calculateCppBenefit({ startAge: 60, monthlyAt65: 1_000 })).toBeCloseTo(12_000 * 0.64, 2);
  });
  it('falls back to the fraction of the maximum without an estimate', () => {
    expect(calculateCppBenefit({ startAge: 65, benefitFraction: 0.5 }))
      .toBeCloseTo(calculateCppBenefit({ startAge: 65 }) / 2, 1);
  });
});

describe('two-person projection', () => {
  it('pays each person their own CPP at their own age', () => {
    const rows = runCashFlowProjection(couple());
    // A is 65 (B is 62): only A's CPP.
    expect(member(at(rows, 65), 'a').cppIncome).toBe(15_600);
    expect(member(at(rows, 65), 'b').cppIncome).toBe(0);
    // A is 68, B is 65: both.
    expect(member(at(rows, 68), 'b').cppIncome).toBe(10_800);
    expect(at(rows, 68).cppIncome).toBe(26_400);
  });

  it('gives both adults OAS from their own 65th birthday', () => {
    const rows = runCashFlowProjection(couple());
    expect(member(at(rows, 65), 'a').oasIncome).toBeGreaterThan(8_000);
    expect(member(at(rows, 65), 'b').oasIncome).toBe(0);
    expect(member(at(rows, 68), 'b').oasIncome).toBeGreaterThan(8_000);
    expect(at(rows, 68).oasIncome).toBeCloseTo(member(at(rows, 68), 'a').oasIncome + member(at(rows, 68), 'b').oasIncome, 0);
  });

  it('stops each salary at that person\'s own retirement', () => {
    const rows = runCashFlowProjection(couple({
      members: [
        { id: 'a', name: 'A', province: 'ON', currentAge: 60, retirementAge: 65 },
        { id: 'b', name: 'B', province: 'ON', currentAge: 57, retirementAge: 65 },
      ],
    }));
    // A retires at 65 (row age 65); B keeps working until B is 65 (row age 68).
    expect(at(rows, 64).employmentIncome).toBe(200_000);
    expect(at(rows, 66).employmentIncome).toBe(80_000);
    expect(at(rows, 68).employmentIncome).toBe(0);
  });

  it('taxes two salaries separately, not as one income', () => {
    const together = runCashFlowProjection(couple({ members: undefined, memberIncomeSources: undefined,
      incomeSources: [{ type: 'Employment', annualAmount: 200_000 }] }));
    const apart = runCashFlowProjection(couple());
    expect(at(apart, 61).totalTax).toBeLessThan(at(together, 61).totalTax - 8_000);
  });

  it('claws back OAS on each person\'s own income', () => {
    // A has a large pension; B has little. Only A loses OAS.
    const rows = runCashFlowProjection(couple({
      currentAge: 66,
      members: [
        { id: 'a', name: 'A', province: 'ON', currentAge: 66 },
        { id: 'b', name: 'B', province: 'ON', currentAge: 66 },
      ],
      memberIncomeSources: [{ memberId: 'a', type: 'Other', annualAmount: 200_000 }],
      rrspBalance: 0,
    }));
    const y = at(rows, 66);
    expect(member(y, 'a').oasClawback).toBeGreaterThan(0);
    expect(member(y, 'b').oasClawback).toBe(0);
  });

  it('keeps the old single-CPP result when members carry no ages', () => {
    const base = couple({
      members: [
        { id: 'a', name: 'A', province: 'ON' },
        { id: 'b', name: 'B', province: 'ON' },
      ],
    });
    const rows = runCashFlowProjection(base);
    expect(at(rows, 65).cppIncome).toBe(calculateCppBenefit({ startAge: 65 }));
    expect(member(at(rows, 65), 'a').cppIncome).toBe(at(rows, 65).cppIncome);
    expect(member(at(rows, 65), 'b').cppIncome).toBe(0);
  });

  it('gives no CPP or OAS to children', () => {
    const rows = runCashFlowProjection(couple({
      endAge: 110,
      members: [
        { id: 'a', name: 'A', province: 'ON', currentAge: 60 },
        { id: 'b', name: 'B', province: 'ON', currentAge: 57 },
        { id: 'k', name: 'Kid', province: 'ON', currentAge: 12 },
      ],
    }));
    expect(member(at(rows, 110), 'k').cppIncome).toBe(0);
    expect(member(at(rows, 110), 'k').oasIncome).toBe(0);
    // With no recorded ownership, accounts belong to the adults only.
    expect(rows.every((r) => member(r, 'k').rrspWithdrawal === 0 && member(r, 'k').tax === 0)).toBe(true);
  });
});

describe('pension income splitting', () => {
  const people = (aPension: number, aAge = 67, bAge = 67) => [
    { id: 'a', province: 'ON' as const, age: aAge, adult: true, incomeBeforeOas: aPension, eligiblePension: aPension, oasGross: 0, oasStartAge: 65 },
    { id: 'b', province: 'ON' as const, age: bAge, adult: true, incomeBeforeOas: 0, eligiblePension: 0, oasGross: 0, oasStartAge: 65 },
  ];

  it('moves pension income to the lower-income spouse when it lowers tax', () => {
    const r = taxMembersWithPensionSplitting(people(100_000), 1);
    const a = r.find((x) => x.id === 'a')!;
    const b = r.find((x) => x.id === 'b')!;
    expect(b.pensionSplit).toBeGreaterThan(0);
    expect(a.pensionSplit).toBeCloseTo(-b.pensionSplit, 6);
    expect(b.pensionSplit).toBeLessThanOrEqual(50_000);
    const unsplitTax = taxMembersWithPensionSplitting([people(100_000)[0]], 1)[0].tax;
    expect(a.tax + b.tax).toBeLessThan(unsplitTax - 5_000);
  });

  it('never moves more than half', () => {
    const r = taxMembersWithPensionSplitting(people(400_000), 1);
    expect(r.find((x) => x.id === 'b')!.pensionSplit).toBeLessThanOrEqual(200_000 + 1e-6);
  });

  it('does nothing with no eligible pension income or one adult', () => {
    const p = people(100_000);
    p[0].eligiblePension = 0;
    expect(taxMembersWithPensionSplitting(p, 1).every((x) => x.pensionSplit === 0)).toBe(true);
    const kid = people(100_000);
    kid[1].adult = false;
    expect(taxMembersWithPensionSplitting(kid, 1).every((x) => x.pensionSplit === 0)).toBe(true);
  });

  it('lowers lifetime tax for a couple drawing one RRSP', () => {
    const input = couple({
      currentAge: 65,
      retirementAge: 65,
      members: [
        { id: 'a', name: 'A', province: 'ON', currentAge: 65 },
        { id: 'b', name: 'B', province: 'ON', currentAge: 65 },
      ],
      memberIncomeSources: [],
      memberTypeShareTimeline: [
        { effectiveYear: 2000, memberId: 'a', rrspShare: 1, tfsaShare: 0.5, nonRegShare: 0.5, cashShare: 0.5 },
        { effectiveYear: 2000, memberId: 'b', rrspShare: 0, tfsaShare: 0.5, nonRegShare: 0.5, cashShare: 0.5 },
      ],
    });
    const rows = runCashFlowProjection(input);
    const split = rows.reduce((s, r) => s + r.memberBreakdown!.filter((m: any) => m.memberId === 'b')
      .reduce((t: number, m: any) => t + (m.pensionSplit ?? 0), 0), 0);
    expect(split).toBeGreaterThan(0);
  });
});

describe('a prepared projection', () => {
  it('gives every run what a fresh projection of the same returns gives', () => {
    const plan = couple({
      inflationRate: 0.02,
      tfsaContribution: 10_000,
      tfsaRoom: { unused: 5_000, people: 2 },
      flexSpendingEnabled: true,
      liabilities: [{ balance: 200_000, interestRate: 0.05, annualPayment: 20_000, interestDeductible: true }],
      survivorCase: { memberId: 'a', lastAge: 80, lifeInsurance: 100_000 },
    });
    const returns = (start: number) => Array.from({ length: 31 }, (_, i) => 0.05 + 0.15 * Math.sin(start + i));
    const run = prepareProjection(plan);
    for (const yearlyReturnRates of [returns(0), returns(2), returns(0)]) {
      expect(run(yearlyReturnRates)).toEqual(runCashFlowProjection({ ...plan, yearlyReturnRates }));
    }
    expect(run()).toEqual(runCashFlowProjection(plan));
  });
});
