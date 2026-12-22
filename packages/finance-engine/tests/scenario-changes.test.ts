import { describe, it, expect } from 'vitest';
import { runCashFlowProjection } from '../src/projection/cash-flow';
import { applyScenarioChanges, buildProjectionPayload } from '../src/projection/household-input';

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

  it('ignores an id that is gone, and hands back the stored records when nothing changes', () => {
    expect(applyScenarioChanges(household.members, expenses, {}).members).toBe(household.members);
    const { members } = applyScenarioChanges(household.members, expenses, { recordChanges: { gone: { annualAmount: 1 } } });
    expect(members).toEqual(household.members);
  });
});
