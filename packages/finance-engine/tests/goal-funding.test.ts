import { describe, expect, it } from 'vitest';
import { firstShortfallYearIndex, runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { fundGoals, type PlannedGoal } from '../src/goals/goal-funding.js';

const plan: CashFlowInput = {
  currentAge: 60, endAge: 90, province: 'ON', employmentIncome: 0, retirementAge: 60, annualExpenses: 50_000,
  inflationRate: 0.02, nominalReturnRate: 0.04, cppStartAge: 65, oasStartAge: 65,
  rrspBalance: 300_000, tfsaBalance: 200_000, nonRegBalance: 200_000, cashBalance: 20_000,
  members: [
    { id: 'a', name: 'Alex', province: 'ON', currentAge: 60, cppMonthlyAt65: 1_100 },
    { id: 'b', name: 'Sam', province: 'ON', currentAge: 60, retirementAge: 60, cppMonthlyAt65: 800 },
  ],
  memberIncomeSources: [],
};
const goal = (id: string, targetAmount: number, more: Partial<PlannedGoal> = {}): PlannedGoal => ({
  id, name: id, targetAmount, targetAge: 65, priority: 'discretionary', category: 'purchase', ...more,
});
const byId = (goals: PlannedGoal[], input = plan) =>
  Object.fromEntries(fundGoals(input, goals).goals.map((g) => [g.id, g]));

describe('fundGoals', () => {
  it('puts a goal\'s cost into the plan', () => {
    const none = fundGoals(plan, []);
    const { goals, leftAtEnd } = fundGoals(plan, [goal('car', 40_000)]);
    expect(goals[0]).toMatchObject({ status: 'paid-for', affordable: 40_000, leftAtEnd });
    // $40,000 at 65 is worth more than that by 90, with growth above inflation.
    expect(none.leftAtEnd - leftAtEnd).toBeGreaterThan(40_000);
  });

  it('pays for essential goals first, then the soonest, and leaves later ones what is left', () => {
    const alone = byId([goal('trip', 100_000, { targetAge: 61 })]);
    expect(alone.trip.status).toBe('paid-for');
    const both = [
      goal('trip', 100_000, { targetAge: 61 }),
      goal('later', 5_000, { targetAge: 80 }),
      goal('care', 380_000, { targetAge: 75, priority: 'essential' }),
    ];
    const result = fundGoals(plan, both);
    expect(result.goals.map((g) => g.id)).toEqual(['care', 'trip', 'later']);
    const [care, trip, later] = result.goals;
    expect(care.status).toBe('paid-for');
    expect(trip.status).toBe('not-paid-for');
    expect(trip.affordable).toBeGreaterThan(0);
    expect(trip.affordable).toBeLessThan(100_000);
    // The trip's money was not used, so the small goal after it still fits.
    expect(later.status).toBe('paid-for');
  });

  it('says how much of a goal fits, and that amount does fit', () => {
    const big = byId([goal('cottage', 900_000)]).cottage;
    expect(big.status).toBe('not-paid-for');
    expect(byId([goal('cottage', big.affordable)]).cottage.status).toBe('paid-for');
    expect(byId([goal('cottage', big.affordable + 10_000)]).cottage.status).toBe('not-paid-for');
  });

  it('finds the later age at which a one-time goal fits', () => {
    const saver: CashFlowInput = {
      ...plan, retirementAge: 66, rrspBalance: 100_000,
      memberIncomeSources: [{ memberId: 'a', type: 'Employment', annualAmount: 160_000 }],
      nonRegBalance: 0, tfsaBalance: 20_000,
    };
    const boat = byId([goal('boat', 200_000, { targetAge: 60 })], saver).boat;
    expect(boat.status).toBe('not-paid-for');
    expect(boat.possibleAge).toBeGreaterThan(60);
    const age = boat.possibleAge!;
    expect(byId([goal('boat', 200_000, { targetAge: age })], saver).boat.status).toBe('paid-for');
    expect(byId([goal('boat', 200_000, { targetAge: age - 1 })], saver).boat.status).toBe('not-paid-for');
  });

  it('reads retirement income as a yearly amount above what the plan spends', () => {
    const income = (amount: number, targetAge: number | null = null) =>
      goal('income', amount, { category: 'retirement', targetAge });
    const base = fundGoals(plan, []).leftAtEnd;
    expect(fundGoals(plan, [income(45_000)]).leftAtEnd).toBe(base);
    const more = fundGoals(plan, [income(52_000)]);
    expect(more.goals[0].status).toBe('paid-for');
    expect(more.leftAtEnd).toBeLessThan(base);
    expect(fundGoals(plan, [income(52_000, 80)]).leftAtEnd).toBeGreaterThan(more.leftAtEnd);
  });

  it('keeps a legacy amount from being spent on later goals', () => {
    const left = fundGoals(plan, []).leftAtEnd;
    const legacy = goal('kids', left - 5_000, { category: 'legacy', targetAge: null, priority: 'essential' });
    const result = byId([legacy, goal('trip', 30_000)]);
    expect(result.kids.status).toBe('paid-for');
    expect(result.trip.status).toBe('not-paid-for');
    expect(byId([{ ...legacy, targetAmount: left + 5_000 }]).kids.status).toBe('not-paid-for');
  });

  it('charges a one-time goal in full in years when the plan spends less, and with flexible spending', () => {
    const cost = (input: CashFlowInput) => fundGoals(input, []).leftAtEnd - fundGoals(input, [goal('car', 30_000, { targetAge: 80 })]).leftAtEnd;
    const phased = { ...plan, spendingPhases: [{ fromAge: 75, factor: 0.5 }] };
    expect(cost(phased) / cost(plan)).toBeGreaterThan(0.8);
    expect(cost({ ...phased, flexSpendingEnabled: true })).toBe(cost(phased));
  });

  it('asks for an age when a purchase has none', () => {
    const result = byId([goal('someday', 10_000, { targetAge: null }), goal('car', 10_000)]);
    expect(result.someday.status).toBe('needs-age');
    expect(result.car.status).toBe('paid-for');
  });

  it('pays for nothing when the plan already runs short', () => {
    const broke = { ...plan, annualExpenses: 120_000 };
    const result = fundGoals(broke, [goal('car', 10_000)]);
    expect(result.planRunsShortAt).toBe(runCashFlowProjection(broke)[firstShortfallYearIndex(runCashFlowProjection(broke))].age);
    expect(result.goals[0]).toMatchObject({ status: 'not-paid-for', affordable: 0, possibleAge: null });
  });
});
