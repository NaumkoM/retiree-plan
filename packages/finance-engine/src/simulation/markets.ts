/**
 * Running a plan through many markets (ADR 0030): where the returns come from, which accounts
 * follow them, and in how many of them the plan lasts. Every tool that asks "what if markets do
 * something else" goes through `marketRuns`.
 */
import type { ProjectionYear } from '@retiree-plan/shared';
import { DEFAULT_MONTE_CARLO_TRIALS } from '@retiree-plan/shared';
import { firstShortfallYearIndex, prepareProjection, resolveReturnRate, type CashFlowInput } from '../projection/cash-flow.js';

/** Runs between pauses, a small fraction of a second's work. */
const BATCH = 10;

export interface Markets {
  /** For each market, the return of every year of the plan. */
  returns: number[][];
  /**
   * The age from which these are the returns of one mix that every account but cash holds, so rates
   * set on accounts are left out. Omit when the returns are the plan's own moved up and down: an
   * account with its own rate then moves by the same amount around that rate.
   */
  oneMixFrom?: number;
}

export interface MarketRun {
  /** Which of the markets this is. */
  index: number;
  years: ProjectionYear[];
  /** Index of the first year the plan can't pay for, or -1 when it lasts. */
  shortfallIndex: number;
}

/**
 * Runs a plan through each market and gives back how many it lasts in: savings cover spending and
 * tax in every retirement year. Pauses between batches, for a server that has others to answer;
 * `finish` runs it in one go. `skip` leaves a market out.
 */
export function* marketRuns(
  plan: CashFlowInput,
  markets: Markets,
  each: (run: MarketRun) => void = () => {},
  skip: (index: number) => boolean = () => false,
): Generator<void, number> {
  const runPlan = prepareProjection(plan);
  let ran = 0;
  let lasted = 0;
  for (let index = 0; index < markets.returns.length; index++) {
    if (skip(index)) continue;
    const years = runPlan(markets.returns[index], markets.oneMixFrom);
    const shortfallIndex = firstShortfallYearIndex(years);
    if (shortfallIndex === -1) lasted++;
    each({ index, years, shortfallIndex });
    if (++ran % BATCH === 0) yield;
  }
  return lasted;
}

/** Runs something that pauses to its end, without pausing. */
export function finish<T>(steps: Generator<void, T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

// ─── Where returns come from ─────────────────────────────────────────────────

/** Numbers from 0 to 1: the same ones each time for a seed, new ones without. */
export function randomFrom(seed?: number): () => number {
  return seed != null ? mulberry32(seed) : Math.random.bind(Math);
}

/**
 * Simple seeded PRNG (Mulberry32).
 * Good enough for simulation; not cryptographic.
 */
export function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Box-Muller transform to generate normal random variates.
 */
export function normalRandom(rand: () => number, mean: number, stdDev: number): number {
  const u1 = 1 - rand(); // (0, 1], so the logarithm is finite
  const u2 = rand();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + stdDev * z;
}

export interface MarketTrialsInput extends CashFlowInput {
  /** Number of simulation trials */
  trials?: number;
  /**
   * Mean annual return (decimal). Omit to use the plan's own return for each
   * year, glide path included; given, it moves every year by the same amount.
   */
  meanReturn?: number;
  /** Standard deviation of annual returns (decimal) */
  stdDevReturn?: number;
  /** Random seed for reproducibility (optional) */
  seed?: number;
}

/** Made-up markets: random years around the plan's own returns. */
export function marketTrials(input: MarketTrialsInput): number[][] {
  const meanShift = input.meanReturn != null ? input.meanReturn - input.nominalReturnRate : 0;
  const stdDev = input.stdDevReturn ?? 0.12;
  const rand = randomFrom(input.seed);
  const meanByYear = Array.from({ length: input.endAge - input.currentAge + 1 }, (_, y) =>
    resolveReturnRate(input.currentAge + y, input.nominalReturnRate, input.glidePathSteps) + meanShift,
  );
  return Array.from({ length: input.trials ?? DEFAULT_MONTE_CARLO_TRIALS }, () =>
    meanByYear.map((mean) => Math.max(-1, normalRandom(rand, mean, stdDev))),
  );
}

/** Past years drawn one at a time, any of them more than once, for every year of the plan. */
export function drawnFromHistory(
  plan: CashFlowInput,
  history: readonly number[],
  options: { trials: number; seed?: number },
): Markets {
  const rand = randomFrom(options.seed);
  const numYears = plan.endAge - plan.currentAge + 1;
  return {
    returns: Array.from({ length: options.trials }, () =>
      Array.from({ length: numYears }, () => history[Math.floor(rand() * history.length)])),
    oneMixFrom: plan.currentAge,
  };
}
