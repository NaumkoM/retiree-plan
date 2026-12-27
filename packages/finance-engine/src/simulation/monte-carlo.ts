import type { MonteCarloResult } from '@retiree-plan/shared';
import { finish, marketRuns, marketTrials, type MarketTrialsInput } from './markets.js';

export type MonteCarloInput = MarketTrialsInput;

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

  const successCount = finish(marketRuns(input, { returns: markets }, ({ index, years }) => {
    for (let y = 0; y < years.length; y++) {
      allTrialNetWorth[index][y] = years[y].totalNetWorth;
    }
  }));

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
