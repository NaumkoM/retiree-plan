import { describe, expect, it } from 'vitest';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { withCost, withLevelIncome, withLivingCosts, withRetirementSpending, withSpendingShape } from '../src/projection/retirement-spending.js';
import { fundGoals } from '../src/goals/goal-funding.js';
import { findMaxSpending } from '../src/optimization/max-spending.js';
import { findNextMoves } from '../src/optimization/next-moves.js';
import { realFactor } from '../src/optimization/plan-outcome.js';
import { successWith } from '../src/simulation/plan-simulations.js';

const base: CashFlowInput = {
  currentAge: 58, endAge: 90, province: 'ON', employmentIncome: 90_000, retirementAge: 62, annualExpenses: 60_000,
  inflationRate: 0.02, nominalReturnRate: 0.045, cppStartAge: 65, oasStartAge: 65,
  rrspBalance: 800_000, tfsaBalance: 150_000, nonRegBalance: 200_000, cashBalance: 20_000,
};
/** Every way a plan can say what it spends. */
const plans: Record<string, CashFlowInput> = {
  'one yearly amount': base,
  'recorded expenses': { ...base, expenseEntries: [{ annualAmount: 45_000 }, { annualAmount: 15_000, startAge: 60, endAge: 80 }] },
  phases: { ...base, spendingPhases: [{ fromAge: 60, factor: 0.9 }, { fromAge: 75, factor: 0.8 }] },
  'a level income': { ...base, retirementIncome: 55_000 },
  'a level income over phases': { ...base, retirementIncome: 55_000, spendingPhases: [{ fromAge: 60, factor: 0.5 }] },
  'flexible spending': { ...base, flexSpendingEnabled: true, spendingPhases: [{ fromAge: 70, factor: 0.9 }] },
};
const livingAt = (plan: CashFlowInput, age: number) => {
  const year = runCashFlowProjection(plan).find((y) => y.age === age)!;
  return (year.livingExpenses ?? 0) * realFactor(plan, age);
};

describe.each(Object.entries(plans))('changing the spending of a plan with %s', (name, plan) => {
  it('scales retirement spending and nothing before it', () => {
    const half = withRetirementSpending(plan, 0.5);
    expect(livingAt(half, 61)).toBeCloseTo(livingAt(plan, 61), 0);
    expect(livingAt(half, 62)).toBeLessThan(livingAt(plan, 62));
    // Flexible spending holds the later years up; every other plan follows at once.
    if (name !== 'flexible spending') {
      for (const age of [62, 76]) expect(livingAt(half, age)).toBeCloseTo(livingAt(plan, age) / 2, 0);
    }
  });

  it('adds a cost on top, at the amount given', () => {
    const plain = { ...plan, flexSpendingEnabled: false };
    const more = withCost(plain, 20_000, 70, 70);
    expect(livingAt(more, 70) - livingAt(plain, 70)).toBeCloseTo(20_000, 0);
    expect(livingAt(more, 71)).toBeCloseTo(livingAt(plain, 71), 0);
  });

  it('sets the amount to live on', () => {
    for (const set of [withLivingCosts(plan, 62, 40_000), withLevelIncome(plan, 40_000)]) {
      for (const age of [62, 80]) expect(livingAt(set, age)).toBeCloseTo(40_000, 0);
      expect(livingAt(set, 61)).toBeCloseTo(livingAt(plan, 61), 0);
    }
    const one = livingAt(withSpendingShape(plan, 62, [{ fromAge: 75, factor: 0.8 }], 1), 62);
    expect(livingAt(withSpendingShape(plan, 62, [{ fromAge: 75, factor: 0.8 }], 1.5), 62)).toBeCloseTo(one * 1.5, 0);
  });

  it('is answered by every tool', () => {
    const [level] = findMaxSpending(plan).answers;
    // The most that lasts does not depend on what the plan spends now, only on the savings at 62.
    expect(level.ifReturnsAreLower).toBeLessThan(level.perYear);
    expect(level.ifYouLiveLonger).toBeLessThan(level.perYear);
    const { goals } = fundGoals(plan, [
      { id: 'castle', name: 'Castle', targetAmount: 5_000_000, targetAge: 70, priority: 'discretionary', category: 'purchase' },
    ]);
    expect(goals[0].status).toBe('not-paid-for');
    expect(goals[0].affordable).toBeLessThan(2_000_000);
    const lasts = (spendingShare: number) => successWith(plan, { equityFraction: 0.6, spendingShare, trials: 100 });
    expect(lasts(3)).toBeLessThan(lasts(0.5));
  });
});

describe('spending less, as a next move', () => {
  it('is offered for a level income, and again after it was accepted', () => {
    const plan = plans['a level income'];
    const move = findNextMoves(plan).moves.find((m) => m.id.startsWith('spend:'))!;
    expect(move.id).toBe('spend:household:95');
    const next = findNextMoves(plan, { accepted: [move.id] });
    expect(next.moves.find((m) => m.id.startsWith('spend:'))?.id).toBe('spend:household:90');
  });
});
