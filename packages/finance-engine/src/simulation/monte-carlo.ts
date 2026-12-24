import type { MonteCarloResult } from '@retiree-plan/shared';
import { DEFAULT_MONTE_CARLO_TRIALS } from '@retiree-plan/shared';
import { firstShortfallYearIndex, prepareProjection, resolveReturnRate, type CashFlowInput } from '../projection/cash-flow.js';

export interface MonteCarloInput extends CashFlowInput {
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

/** Every trial's return for each year of the plan: random years around the plan's own returns. */
export function marketTrials(input: MonteCarloInput): number[][] {
  const meanShift = input.meanReturn != null ? input.meanReturn - input.nominalReturnRate : 0;
  const stdDev = input.stdDevReturn ?? 0.12;
  const rand = input.seed != null ? mulberry32(input.seed) : Math.random.bind(Math);
  const meanByYear = Array.from({ length: input.endAge - input.currentAge + 1 }, (_, y) =>
    resolveReturnRate(input.currentAge + y, input.nominalReturnRate, input.glidePathSteps) + meanShift,
  );
  return Array.from({ length: input.trials ?? DEFAULT_MONTE_CARLO_TRIALS }, () =>
    meanByYear.map((mean) => Math.max(-1, normalRandom(rand, mean, stdDev))),
  );
}

/**
 * Run a Monte Carlo simulation over cash-flow projections.
 * Each trial uses a randomised return sequence drawn from a
 * normal distribution with the specified mean and standard deviation.
 */
export function runMonteCarloSimulation(input: MonteCarloInput): MonteCarloResult {
  const markets = marketTrials(input);
  const trials = markets.length;
  const numYears = input.endAge - input.currentAge + 1;
  const allTrialNetWorth: number[][] = Array.from({ length: trials }, () =>
    new Array<number>(numYears).fill(0),
  );

  let successCount = 0;
  const runPlan = prepareProjection(input);

  for (let t = 0; t < trials; t++) {
    const projection = runPlan(markets[t]);

    for (let y = 0; y < projection.length; y++) {
      allTrialNetWorth[t][y] = projection[y].totalNetWorth;
    }

    // Success = savings cover spending and tax in every retirement year
    const depleted = firstShortfallYearIndex(projection) !== -1;
    if (!depleted) successCount++;
  }

  // Calculate percentiles by year
  const distributionByYear = [];
  for (let y = 0; y < numYears; y++) {
    const values = allTrialNetWorth.map((trial) => trial[y]).sort((a, b) => a - b);
    distributionByYear.push({
      year: new Date().getFullYear() + y,
      min: values[0],
      p5: percentile(values, 0.05),
      p25: percentile(values, 0.25),
      median: percentile(values, 0.5),
      p75: percentile(values, 0.75),
      p95: percentile(values, 0.95),
      max: values[values.length - 1],
    });
  }

  return {
    scenarioId: '',
    trials,
    successRate: Math.round((successCount / trials) * 10000) / 10000,
    percentiles: {
      p5: [],
      p25: [],
      p50: [],
      p75: [],
      p95: [],
    },
    distributionByYear,
  };
}

function percentile(sorted: number[], p: number): number {
  const index = Math.floor(p * (sorted.length - 1));
  return sorted[index];
}
