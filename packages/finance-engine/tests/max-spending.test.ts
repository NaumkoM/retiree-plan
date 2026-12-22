import { describe, expect, it } from 'vitest';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { findMaxSpending } from '../src/optimization/max-spending.js';
import { outcomeOf } from '../src/optimization/plan-outcome.js';

const plan: CashFlowInput = {
  currentAge: 58, endAge: 92, province: 'ON', employmentIncome: 0, retirementAge: 62, annualExpenses: 70_000,
  inflationRate: 0.021, nominalReturnRate: 0.045, cppStartAge: 65, oasStartAge: 65,
  rrspBalance: 700_000, tfsaBalance: 150_000, nonRegBalance: 200_000, cashBalance: 20_000,
  members: [
    { id: 'a', name: 'Alex', province: 'ON', currentAge: 58, cppMonthlyAt65: 1_200 },
    { id: 'b', name: 'Sam', province: 'ON', currentAge: 57, retirementAge: 61, cppMonthlyAt65: 900 },
  ],
  memberIncomeSources: [
    { memberId: 'a', type: 'Employment', annualAmount: 95_000 },
    { memberId: 'b', type: 'Employment', annualAmount: 60_000 },
  ],
};
const answer = (input: CashFlowInput, shape: string, leaveBehind = 0) =>
  findMaxSpending(input, { leaveBehind }).answers.find((a) => a.shape === shape)!;
/** The plan spending a level amount from retirement on. */
const spending = (perYear: number): CashFlowInput => ({ ...plan, spendingPhases: [{ fromAge: 62, factor: perYear / 70_000 }] });
const short = (input: CashFlowInput) => runCashFlowProjection(input).some((y) => y.netCashFlow < -1);

describe('findMaxSpending', () => {
  it('finds the level amount that only just lasts', () => {
    const { perYear, years } = answer(plan, 'level');
    expect(short(spending(perYear - 100))).toBe(false);
    expect(short(spending(perYear + 300))).toBe(true);
    expect(years.at(-1)!.netWorth).toBeLessThan(perYear / 2);
    const amounts = years.filter((y) => y.age >= 62).map((y) => y.spending);
    expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
  });

  it('gives more in the early years when spending falls later', () => {
    const level = answer(plan, 'level');
    const early = answer(plan, 'more-early');
    expect(early.perYear).toBeGreaterThan(level.perYear);
    expect(early.steps.map((s) => s.fromAge)).toEqual([62, 75, 85]);
    expect(early.steps[1].perYear / early.perYear).toBeCloseTo(0.85, 2);
    expect(early.steps[2].perYear / early.perYear).toBeCloseTo(0.75, 2);
    expect(level.steps).toEqual([{ fromAge: 62, perYear: level.perYear }]);
  });

  it('gives less with lower returns, a longer life, or money to leave behind', () => {
    const level = answer(plan, 'level');
    expect(level.ifReturnsAreLower).toBeLessThan(level.perYear);
    expect(level.ifYouLiveLonger).toBeLessThan(level.perYear);
    const leaving = answer(plan, 'level', 300_000);
    expect(leaving.perYear).toBeLessThan(level.perYear);
    const input = spending(leaving.perYear);
    const left = outcomeOf(input, runCashFlowProjection(input)).afterTaxEstate;
    expect(left).toBeGreaterThan(295_000);
    expect(left).toBeLessThan(320_000);
  });

  it('does not depend on what the plan says retirement costs, or on flexible spending', () => {
    const level = answer(plan, 'level').perYear;
    const other = { ...plan, spendingPhases: [{ fromAge: 62, factor: 0.5 }, { fromAge: 80, factor: 0.4 }] };
    expect(Math.abs(answer(other, 'level').perYear - level)).toBeLessThan(200);
    expect(Math.abs(answer({ ...other, flexSpendingEnabled: true }, 'level').perYear - level)).toBeLessThan(200);
    expect(findMaxSpending(other).plannedPerYear).toBe(35_000);
    expect(findMaxSpending(plan).plannedPerYear).toBe(70_000);
  });

  it('starts now for someone retired, with the later steps relative to their age', () => {
    const retired: CashFlowInput = {
      ...plan, currentAge: 78, retirementAge: 62, memberIncomeSources: [],
      members: [{ id: 'a', name: 'Alex', province: 'ON', currentAge: 78, cppMonthlyAt65: 1_200 }],
    };
    const result = findMaxSpending(retired);
    expect(result.fromAge).toBe(78);
    const early = result.answers.find((a) => a.shape === 'more-early')!;
    expect(early.steps.map((s) => s.fromAge)).toEqual([78, 85]);
    expect(early.steps[1].perYear / early.perYear).toBeCloseTo(0.75 / 0.85, 2);
  });

  it('says when the plan already runs short before retirement, and answers for retirement anyway', () => {
    const tight: CashFlowInput = {
      ...plan, rrspBalance: 0, tfsaBalance: 0, nonRegBalance: 0, cashBalance: 0, annualExpenses: 200_000, cppStartAge: 62,
    };
    const result = findMaxSpending(tight);
    expect(result.shortBeforeRetirement).toBe(58);
    expect(result.answers[0].perYear).toBeGreaterThan(0);
    expect(findMaxSpending(plan).shortBeforeRetirement).toBeNull();
  });

  it('has no answer for a plan with no spending', () => {
    expect(findMaxSpending({ ...plan, annualExpenses: 0 }).answers).toEqual([]);
  });
});
