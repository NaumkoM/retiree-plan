import { describe, it, expect } from 'vitest';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';

const plan: CashFlowInput = {
  currentAge: 60,
  endAge: 75,
  province: 'ON',
  employmentIncome: 0,
  retirementAge: 65,
  annualExpenses: 60_000,
  inflationRate: 0,
  nominalReturnRate: 0.04,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 500_000,
  tfsaBalance: 100_000,
  nonRegBalance: 100_000,
};
const sources = [
  { type: 'Employment', annualAmount: 80_000 },
  { type: 'Pension', annualAmount: 30_000, startAge: 65 },
  { type: 'Rental', annualAmount: 10_000 },
];
const kindsAt = (input: CashFlowInput, age: number) => {
  const row = runCashFlowProjection(input).find((r) => r.age === age)!;
  return [row.employmentIncome, row.workIncome, row.pensionIncome];
};

describe('pay and pensions in each year', () => {
  it('splits a household\'s entered income', () => {
    const input = { ...plan, incomeSources: sources };
    expect(kindsAt(input, 62)).toEqual([90_000, 80_000, 0]);
    expect(kindsAt(input, 67)).toEqual([40_000, 0, 30_000]);
  });

  it('splits it when each person has their own age, and shrinks a pension that passes to a survivor', () => {
    const input: CashFlowInput = {
      ...plan,
      members: [
        { id: 'a', name: 'A', province: 'ON', currentAge: 60 },
        { id: 'b', name: 'B', province: 'ON', currentAge: 58 },
      ],
      memberIncomeSources: sources.map((source) => ({ ...source, memberId: 'a' })),
    };
    expect(kindsAt(input, 62)).toEqual([90_000, 80_000, 0]);
    expect(kindsAt(input, 67)).toEqual([40_000, 0, 30_000]);
    const late = { ...input, survivorCase: { memberId: 'a', lastAge: 66 } };
    expect(kindsAt(late, 67)).toEqual([28_000, 0, 18_000]);
  });

  it('counts a single pay amount as pay', () => {
    expect(kindsAt({ ...plan, employmentIncome: 70_000 }, 61)).toEqual([70_000, 70_000, 0]);
  });
});
