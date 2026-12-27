import { describe, expect, it } from 'vitest';
import { firstShortfallYearIndex, prepareProjection, runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { marketTrials } from '../src/simulation/markets.js';
import { runMonteCarloSimulation } from '../src/simulation/monte-carlo.js';
import { findLevelIncome } from '../src/optimization/level-income.js';
import { realFactor } from '../src/optimization/plan-outcome.js';

const plan: CashFlowInput = {
  currentAge: 58, endAge: 92, province: 'ON', employmentIncome: 0, retirementAge: 62, annualExpenses: 70_000,
  inflationRate: 0.021, nominalReturnRate: 0.045, cppStartAge: 70, oasStartAge: 70,
  rrspBalance: 700_000, tfsaBalance: 150_000, nonRegBalance: 200_000, cashBalance: 20_000,
  members: [
    { id: 'a', name: 'Alex', province: 'ON', currentAge: 58, cppMonthlyAt65: 1_200 },
    { id: 'b', name: 'Sam', province: 'ON', currentAge: 57, retirementAge: 61, cppMonthlyAt65: 900 },
  ],
  memberIncomeSources: [
    { memberId: 'a', type: 'Employment', annualAmount: 95_000 },
    { memberId: 'b', type: 'Employment', annualAmount: 60_000 },
  ],
  liabilities: [{ name: 'Loan', balance: 60_000, interestRate: 0.05, annualPayment: 9_000 }],
};
const draw = { trials: 200, seed: 7 };
const chanceOf = (retirementIncome: number) => runMonteCarloSimulation({ ...plan, ...draw, retirementIncome }).successRate;
const real = (input: CashFlowInput, field: 'expenses' | 'netIncome' | 'livingExpenses') =>
  runCashFlowProjection(input).filter((y) => y.age >= 62).map((y) => Math.round(y[field]! * realFactor(input, y.age)));

describe('retirementIncome', () => {
  it('is the whole of retirement spending, with debt payments inside it', () => {
    const input = { ...plan, retirementIncome: 60_000 };
    expect(new Set(real(input, 'expenses'))).toEqual(new Set([60_000]));
    const living = real(input, 'livingExpenses');
    expect(living[0]).toBeLessThan(52_500);
    expect(living.at(-1)).toBe(60_000);
    // Nothing changes while they work.
    const working = (p: CashFlowInput) => runCashFlowProjection(p).filter((y) => y.age < 62);
    expect(working(input)).toEqual(working(plan));
  });

  it('pays a debt off early on top of the level income', () => {
    const input = { ...plan, retirementIncome: 60_000, liabilities: [{ ...plan.liabilities![0], payoffAge: 63 }] };
    const spent = real(input, 'expenses');
    expect(spent[0]).toBe(60_000);
    expect(spent[1]).toBeGreaterThan(75_000);
    expect(spent[2]).toBe(60_000);
  });
});

describe('findLevelIncome', () => {
  it('finds the most that lasts in 95% of the trials, to the nearest $100', () => {
    const { perYear, years, fromAge, plannedPerYear } = findLevelIncome(plan, draw);
    expect(chanceOf(perYear!)).toBeGreaterThanOrEqual(0.95);
    expect(chanceOf(perYear! + 100)).toBeLessThan(0.95);
    expect(perYear! % 100).toBe(0);
    expect(fromAge).toBe(62);
    expect(plannedPerYear).toBe(real(plan, 'expenses')[0]);
    expect(years).toHaveLength(31);
    expect(years.every((y) => Math.abs(y.spending - perYear!) <= 1)).toBe(true);
  });

  // Most markets are never run, so the answer is checked against running all of them.
  it.each<[string, CashFlowInput, number]>([
    ['a loan that bought an account, in rough markets', {
      ...plan, currentAge: 40, endAge: 98, retirementAge: 66, members: plan.members!.map((m) => ({ ...m, currentAge: 40, retirementAge: 66 })), tfsaBalance: 80_000, nonRegBalance: 900_000, withdrawalStrategy: 'tfsa-first',
      liabilities: [{
        name: 'Loan', balance: 400_000, interestRate: 0.05, interestDeductible: true,
        investment: { value: 500_000, costBasis: 420_000, incomeYield: 0.03, payouts: 'repay-loan', whenSold: 'repay-share', sell: 'last' },
      }],
    }, 0.18],
    ['someone retired with little besides pensions', { ...plan, currentAge: 71, endAge: 95, retirementAge: 71, rrspBalance: 60_000, nonRegBalance: 0, liabilities: [] }, 0.12],
    ['calm markets', { ...plan, glidePathSteps: [{ age: 58, returnRate: 0.06 }, { age: 75, returnRate: 0.035 }] }, 0.06],
  ])('is right for every trial: %s', (_, input, stdDevReturn) => {
    const draws = { trials: 600, seed: 11, stdDevReturn };
    const { perYear } = findLevelIncome(input, draws);
    expect(perYear).toBeGreaterThan(0);
    const chance = (retirementIncome: number) => runMonteCarloSimulation({ ...input, ...draws, retirementIncome }).successRate;
    expect(chance(perYear!)).toBeGreaterThanOrEqual(0.95);
    expect(chance(perYear! + 100)).toBeLessThan(0.95);
  }, 30_000);

  it('gives more when it may fall short more often, and the same answer when asked again', () => {
    const { perYear } = findLevelIncome(plan, draw);
    expect(findLevelIncome(plan, { ...draw, chance: 0.75 }).perYear).toBeGreaterThan(perYear!);
    expect(findLevelIncome(plan, draw).perYear).toBe(perYear);
  }, 30_000); // Three whole searches, about five seconds together.

  it('does not depend on what the plan says retirement costs', () => {
    const { perYear } = findLevelIncome(plan, draw);
    const other = { ...plan, flexSpendingEnabled: true, spendingPhases: [{ fromAge: 62, factor: 0.5 }] };
    expect(findLevelIncome(other, draw).perYear).toBe(perYear);
  });

  it('has no answer when the years before retirement already fall short', () => {
    const broke = { ...plan, annualExpenses: 400_000, retirementAge: 66 };
    expect(findLevelIncome(broke, draw)).toMatchObject({ perYear: null, years: [] });
  });
});

describe('marketTrials', () => {
  it('draws the markets a simulation with the same seed goes through', () => {
    const run = prepareProjection(plan);
    const lasted = marketTrials({ ...plan, ...draw }).filter((market) => firstShortfallYearIndex(run(market)) === -1).length;
    expect(lasted / 200).toBe(runMonteCarloSimulation({ ...plan, ...draw }).successRate);
  });
});

describe('rrsp-then-tfsa', () => {
  it('draws RRSPs until CPP or OAS starts, then TFSAs', () => {
    const years = runCashFlowProjection({ ...plan, withdrawalStrategy: 'rrsp-then-tfsa', rrifConversionAge: 71 });
    const at = (age: number) => years.find((y) => y.age === age)!;
    expect(at(66).rrspWithdrawal).toBeGreaterThan(0);
    expect(at(66).tfsaWithdrawal + at(66).nonRegWithdrawal).toBe(0);
    // Alex is 70 and paid CPP and OAS from here on, before any RRIF minimum.
    expect(at(70).tfsaWithdrawal).toBeGreaterThan(0);
    expect(at(70).rrspWithdrawal).toBe(0);
  });

  it('sells the non-registered account only when nothing else is left', () => {
    const years = runCashFlowProjection({
      ...plan, withdrawalStrategy: 'rrsp-then-tfsa', rrspBalance: 60_000, tfsaBalance: 60_000, nonRegBalance: 900_000,
    });
    const first = years.findIndex((y) => y.age >= plan.retirementAge && y.nonRegWithdrawal > 0);
    expect(first).toBeGreaterThan(0);
    expect(years[first].rrspBalance + years[first].tfsaBalance).toBeLessThan(1);
  });
});
