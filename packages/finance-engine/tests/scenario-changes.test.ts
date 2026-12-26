import { describe, it, expect } from 'vitest';
import { runCashFlowProjection } from '../src/projection/cash-flow';
import { buildProjectionPayload } from '../src/projection/household-input';
import { applyScenarioChanges, withPlanChanges } from '../src/projection/scenario-assumptions';

const today = new Date('2026-06-15T12:00:00');
const household = {
  members: [
    {
      id: 'm1', name: 'Alex', province: 'ON', dateOfBirth: '1980-01-01', retirementAge: 65,
      incomeSources: [
        { id: 'i1', type: 'Employment', annualAmount: 120_000 },
        { id: 'i2', type: 'Pension', annualAmount: 50_000, startAge: 65, indexToInflation: false },
      ],
    },
    {
      id: 'm2', name: 'Sam', province: 'ON', dateOfBirth: '1979-01-01', retirementAge: 65,
      incomeSources: [{ id: 'i3', type: 'Employment', annualAmount: 130_000 }],
    },
  ],
  accounts: [{ id: 'a1', type: 'NON_REG', balance: 1_500_000, annualContribution: 0 }],
};
const expenses = [
  { id: 'e1', annualAmount: 80_000 },
  { id: 'e2', annualAmount: 7_500, startAge: 65 },
];
const early = {
  retirementAge: 55,
  lifeExpectancy: 90,
  memberRetirementAges: { m2: 55 },
  recordChanges: { i2: { annualAmount: 30_000 }, e2: { startAge: 55 } },
};

describe('changes one scenario makes', () => {
  it('sets the other member\'s retirement age, an income and an expense', () => {
    const input = buildProjectionPayload(household, early, expenses, { today }) as any;
    expect(input.members.find((m: any) => m.id === 'm2').retirementAge).toBe(55);
    expect(input.memberIncomeSources.find((s: any) => s.type === 'Pension')).toMatchObject({
      annualAmount: 30_000, startAge: 65, indexToInflation: false,
    });
    expect(input.expenseEntries[1]).toMatchObject({ annualAmount: 7_500, startAge: 55 });

    const plain = buildProjectionPayload(household, { retirementAge: 55 }, expenses, { today }) as any;
    expect(plain.members.find((m: any) => m.id === 'm2').retirementAge).toBe(65);
    expect(household.members[1].retirementAge).toBe(65);
  });

  it('ends both salaries at the scenario\'s ages', () => {
    const pay = (params: Record<string, unknown>) =>
      runCashFlowProjection(buildProjectionPayload(household, params, expenses, { today })!)
        .filter((row) => row.employmentIncome > 0).length;
    expect(pay(early)).toBeLessThan(pay({ ...early, memberRetirementAges: undefined }));
  });

  it('keeps the plan on the same person\'s ages when a change lowers an income', () => {
    // Alex earns the most only with the pension counted; the scenario must not switch to Sam.
    const input = buildProjectionPayload(
      household, { recordChanges: { i2: { annualAmount: 1_000 } } }, expenses, { today },
    )!;
    expect(input.currentAge).toBe(46);
  });

  it('starts one person\'s CPP and OAS at their own ages, at the higher deferred amounts', () => {
    const plan = { lifeExpectancy: 90, inflationRate: 0, cppStartAge: 65, oasStartAge: 65 };
    const rows = (params: Record<string, unknown>) =>
      runCashFlowProjection(buildProjectionPayload(household, { ...plan, ...params }, expenses, { today })!);
    const of = (row: any, id: string) => row.memberBreakdown.find((part: any) => part.memberId === id);
    const deferred = rows({ memberBenefitStarts: { m1: { cppStartAge: 70, oasStartAge: 70 } } });
    const plain = rows({});
    const first = deferred.find((row) => of(row, 'm1').cppIncome > 0)!;
    expect(first.age).toBe(70);
    const same = plain.find((row) => row.age === 70)!;
    // 0.7% a month for CPP and 0.6% for OAS, for the 60 months from 65 to 70.
    expect(of(first, 'm1').cppIncome / of(same, 'm1').cppIncome).toBeCloseTo(1.42, 3);
    const oas = (row: any) => of(row, 'm1').oasIncome + (of(row, 'm1').oasClawback ?? 0);
    expect(oas(first) / oas(same)).toBeCloseTo(1.36, 3);
    // Sam still starts at the scenario's ages.
    expect(of(deferred.find((row) => row.age === 64)!, 'm2').cppIncome).toBeGreaterThan(0);
  });

  it('lays one run\'s changes over a scenario without losing its own', () => {
    const merged = withPlanChanges(
      { ...early, memberBenefitStarts: { m1: { cppStartAge: 70 } } },
      { recordChanges: { i2: { startAge: 60 } }, memberBenefitStarts: { m1: { oasStartAge: 67 } }, memberRetirementAges: { m1: 60 } },
    );
    expect(merged).toEqual({
      ...early,
      memberRetirementAges: { m1: 60, m2: 55 },
      memberBenefitStarts: { m1: { cppStartAge: 70, oasStartAge: 67 } },
      recordChanges: { i2: { annualAmount: 30_000, startAge: 60 }, e2: { startAge: 55 } },
    });
  });

  it('ignores an id that is gone, and hands back the stored records when nothing changes', () => {
    expect(applyScenarioChanges(household.members, expenses, {}).members).toBe(household.members);
    const { members } = applyScenarioChanges(household.members, expenses, { recordChanges: { gone: { annualAmount: 1 } } });
    expect(members).toEqual(household.members);
  });
});
