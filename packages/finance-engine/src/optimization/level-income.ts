/**
 * What steady income can we count on?
 *
 * Finds the most a household can have to spend after tax, the same amount in today's dollars in
 * every retirement year, that its savings still pay for in a given share of the market trials
 * (ADR 0020). Debt payments come out of it.
 */
import { DEFAULT_MONTE_CARLO_TRIALS } from '@retiree-plan/shared';
import { firstShortfallYearIndex, prepareProjection, runCashFlowProjection, type CashFlowInput } from '../projection/cash-flow.js';
import { marketTrials } from '../simulation/monte-carlo.js';
import { outcomeOf, planYears, realFactor, type PlanYear } from './plan-outcome.js';

/** Amounts are found to the nearest step, rounded down, in today's dollars. */
const STEP = 100;
const HIGHEST = 100_000_000;
const DEFAULT_CHANCE = 0.95;
/** Asking again about an unchanged plan gives the same answer. */
const DEFAULT_SEED = 42;

export interface LevelIncomeOptions {
  /** Share of the market trials the income has to last in. Default 0.95. */
  chance?: number;
  trials?: number;
  stdDevReturn?: number;
  seed?: number;
}

/** Every amount is in today's dollars. */
export interface LevelIncomeResult {
  /** The primary member's age the income starts at: retirement, or now if already retired. */
  fromAge: number;
  chance: number;
  trials: number;
  /** Yearly income after tax, or null when the plan falls short too often before any of it is spent. */
  perYear: number | null;
  /** What the plan itself spends in the first of those years, debt payments included. */
  plannedPerYear: number;
  /** Every retirement year at the plan's own returns, living on this income. Empty when there is none. */
  years: PlanYear[];
  /** Tax over those years, and what is left at the end after the final tax bill. */
  retirementTax: number;
  afterTaxEstate: number;
}

/** Finds the highest level retirement income that lasts in `chance` of the market trials. */
export function findLevelIncome(plan: CashFlowInput, options: LevelIncomeOptions = {}): LevelIncomeResult {
  const chance = options.chance ?? DEFAULT_CHANCE;
  const trials = options.trials ?? DEFAULT_MONTE_CARLO_TRIALS;
  const fromAge = Math.max(plan.currentAge, plan.retirementAge);
  // The amount is the answer here, so nothing else may move it from year to year.
  const livingOn = (perYear: number): CashFlowInput => ({ ...plan, flexSpendingEnabled: false, retirementIncome: perYear });

  const markets = marketTrials({ ...plan, trials, stdDevReturn: options.stdDevReturn, seed: options.seed ?? DEFAULT_SEED });
  // Most failures allowed, and for each trial the highest amount known to last and the lowest known not to.
  const allowed = trials - Math.ceil(trials * chance - 1e-9);
  const lasted = new Array<number>(trials).fill(-1);
  const failed = new Array<number>(trials).fill(Infinity);

  /** Whether an amount lasts often enough. A trial that lasts at one amount lasts at every lower one. */
  const works = (perYear: number): boolean => {
    let failures = failed.filter((amount) => amount <= perYear).length;
    if (failures > allowed) return false;
    let runPlan: ReturnType<typeof prepareProjection> | undefined;
    for (let t = 0; t < trials; t++) {
      if (failed[t] <= perYear || lasted[t] >= perYear) continue;
      runPlan ??= prepareProjection(livingOn(perYear));
      if (firstShortfallYearIndex(runPlan(markets[t])) === -1) {
        lasted[t] = perYear;
      } else {
        failed[t] = perYear;
        if (++failures > allowed) return false;
      }
    }
    return true;
  };

  const planned = runCashFlowProjection(plan).find((y) => y.age === fromAge);
  const plannedPerYear = planned ? Math.round(planned.expenses * realFactor(plan, fromAge)) : 0;
  const answer = { fromAge, chance, trials, plannedPerYear };
  if (!works(0)) return { ...answer, perYear: null, years: [], retirementTax: 0, afterTaxEstate: 0 };

  let low = 0;
  let high = Math.max(STEP, Math.ceil(plannedPerYear / STEP) * STEP);
  while (high < HIGHEST && works(high)) {
    low = high;
    high *= 2;
  }
  while (high - low > STEP) {
    const middle = low + Math.round((high - low) / 2 / STEP) * STEP;
    if (works(middle)) low = middle;
    else high = middle;
  }

  const input = livingOn(low);
  const years = runCashFlowProjection(input);
  const retired = planYears(input, years).filter((y) => y.age >= fromAge);
  return {
    ...answer,
    perYear: low,
    years: retired,
    retirementTax: retired.reduce((sum, y) => sum + y.tax, 0),
    afterTaxEstate: outcomeOf(input, years).afterTaxEstate,
  };
}
