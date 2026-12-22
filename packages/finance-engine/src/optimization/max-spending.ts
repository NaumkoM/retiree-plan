/**
 * How much can we spend?
 *
 * Finds the most a household can spend each year of retirement without running out, by running
 * the whole projection with the plan's retirement spending scaled up or down until it only just
 * lasts. Answers for level spending and for spending more early on.
 */
import { runCashFlowProjection, type CashFlowInput, type SpendingPhase } from '../projection/cash-flow.js';
import { outcomeOf, planYears, realFactor, withLongerLife, withLowerReturns, type PlanYear } from './plan-outcome.js';

export type SpendingShape = 'level' | 'more-early';

/**
 * Spending by age, as a share of the first retirement years'. Most retired households spend less
 * as they get older, before any care costs.
 */
const SHAPES: Record<SpendingShape, readonly SpendingPhase[]> = {
  level: [],
  'more-early': [{ fromAge: 75, factor: 0.85 }, { fromAge: 85, factor: 0.75 }],
};

/** The search stops when the answer is known to this share of the plan's spending. */
const PRECISION = 0.001;
const MOST_TIMES_PLAN = 50;

export interface MaxSpendingOptions {
  /** Amount to leave behind after tax, in today's dollars. Default 0. */
  leaveBehind?: number;
}

/** The most the household can spend with one shape. Every amount is a year's, in today's dollars. */
export interface SpendingAnswer {
  shape: SpendingShape;
  /** Spending in the first year of retirement, debt payments left out. */
  perYear: number;
  /** Spending from each age on. */
  steps: { fromAge: number; perYear: number }[];
  /** The first-year amount when returns are 1 point lower, and when life is 5 years longer. */
  ifReturnsAreLower: number;
  ifYouLiveLonger: number;
  years: PlanYear[];
}

export interface MaxSpendingResult {
  /** The primary member's age the answer starts from: retirement, or now if already retired. */
  fromAge: number;
  /** The plan's own spending in that year. */
  plannedPerYear: number;
  /** First age before retirement that the plan can't pay for, which this does not fix, or null. */
  shortBeforeRetirement: number | null;
  /** Empty when the plan has no spending to scale. */
  answers: SpendingAnswer[];
}

function phaseFactor(phases: readonly SpendingPhase[], age: number): number {
  return [...phases].sort((a, b) => b.fromAge - a.fromAge).find((p) => p.fromAge <= age)?.factor ?? 1;
}

/** The plan with retirement spending following a shape, `scale` times its full amount. */
function spendingAt(plan: CashFlowInput, from: number, shape: SpendingShape, scale: number): CashFlowInput {
  const steps = SHAPES[shape];
  // Someone already past a step is spending the lower amount now, so the rest is relative to it.
  const start = phaseFactor(steps, from);
  return {
    ...plan,
    // The amount is the answer here, so nothing else may move it from year to year.
    flexSpendingEnabled: false,
    spendingPhases: [
      ...(plan.spendingPhases ?? []).filter((p) => p.fromAge < from),
      { fromAge: from, factor: scale },
      ...steps.filter((s) => s.fromAge > from).map((s) => ({ fromAge: s.fromAge, factor: (scale * s.factor) / start })),
    ],
  };
}

/** Whether spending from `from` on is always paid for and enough is left at the end. */
function lasts(input: CashFlowInput, from: number, leaveBehind: number): boolean {
  const years = runCashFlowProjection(input);
  if (years.some((y) => y.age >= from && y.netCashFlow < -1)) return false;
  return outcomeOf(input, years).afterTaxEstate >= leaveBehind;
}

/** The largest scale for which `works` holds, taking it to hold for every smaller one. */
function largestScale(works: (scale: number) => boolean): number {
  if (!works(0)) return 0;
  let low = 0;
  let high = 1;
  while (works(high)) {
    low = high;
    high *= 2;
    if (high > MOST_TIMES_PLAN) return low;
  }
  while (high - low > PRECISION) {
    const middle = (low + high) / 2;
    if (works(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/** Finds the most the household can spend in retirement, for each spending shape. */
export function findMaxSpending(plan: CashFlowInput, options: MaxSpendingOptions = {}): MaxSpendingResult {
  const leaveBehind = Math.max(0, options.leaveBehind ?? 0);
  const from = Math.max(plan.currentAge, plan.retirementAge);
  const living = (years: ReturnType<typeof runCashFlowProjection>, age: number) => {
    const year = years.find((y) => y.age === age);
    return year ? Math.round((year.livingExpenses ?? year.expenses) * realFactor(plan, age)) : 0;
  };

  const planned = runCashFlowProjection(plan);
  const short = planned.find((y) => y.age < from && y.netCashFlow < -1);
  // What scaling starts from: the plan's spending with no phases applied in retirement.
  const full = living(runCashFlowProjection(spendingAt(plan, from, 'level', 1)), from);

  const solve = (input: CashFlowInput, shape: SpendingShape) =>
    largestScale((scale) => lasts(spendingAt(input, from, shape, scale), from, leaveBehind));

  const answers = full <= 0 ? [] : (Object.keys(SHAPES) as SpendingShape[]).map((shape): SpendingAnswer => {
    const input = spendingAt(plan, from, shape, solve(plan, shape));
    const years = runCashFlowProjection(input);
    return {
      shape,
      perYear: living(years, from),
      steps: input.spendingPhases!
        .filter((p) => p.fromAge >= from && p.fromAge <= plan.endAge)
        .map((p) => ({ fromAge: p.fromAge, perYear: living(years, p.fromAge) })),
      ifReturnsAreLower: Math.round(full * solve(withLowerReturns(plan), shape)),
      ifYouLiveLonger: Math.round(full * solve(withLongerLife(plan), shape)),
      years: planYears(input, years),
    };
  });

  return {
    fromAge: from,
    plannedPerYear: living(planned, from),
    shortBeforeRetirement: short?.age ?? null,
    answers,
  };
}
