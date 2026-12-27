import { describe, expect, it } from 'vitest';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { inTodaysDollars } from '../src/projection/todays-dollars.js';
import { backtestPlan, guardrailsOnPlan, successWith } from '../src/simulation/plan-simulations.js';
import { finish, marketRuns, marketTrials } from '../src/simulation/markets.js';
import { runHistoricalBootstrapSimulation } from '../src/simulation/historical-bootstrap.js';
import { runMonteCarloSimulation } from '../src/simulation/monte-carlo.js';
import { withRetirementSpending } from '../src/projection/retirement-spending.js';
import { compareRetirementAges, withRetirementAge } from '../src/optimization/retirement-age.js';

const plan: CashFlowInput = {
  currentAge: 50, endAge: 90, retirementAge: 60, province: 'ON', employmentIncome: 0,
  members: [
    { id: 'a', name: 'Alex', province: 'ON', currentAge: 50 },
    { id: 'b', name: 'Sam', province: 'ON', currentAge: 48, retirementAge: 60 },
  ],
  memberIncomeSources: [
    { memberId: 'a', type: 'Employment', annualAmount: 110_000, endAge: 60 },
    { memberId: 'a', type: 'Pension', annualAmount: 20_000, startAge: 60 },
    { memberId: 'b', type: 'Employment', annualAmount: 60_000 },
  ],
  annualExpenses: 85_000, inflationRate: 0.02, nominalReturnRate: 0.05, cppStartAge: 65, oasStartAge: 65,
  rrspBalance: 500_000, tfsaBalance: 120_000, nonRegBalance: 80_000, cashBalance: 20_000,
  rrspContribution: 10_000, tfsaContribution: 7_000,
  liabilities: [{ name: 'Mortgage', balance: 150_000, interestRate: 0.045, annualPayment: 18_000 }],
};
const flat = (rate: number, first = 1970, last = 2024) => Array.from({ length: last - first + 1 }, (_, i) => [
  { year: first + i, asset: 'TSX', returnRate: rate }, { year: first + i, asset: 'CA_BOND', returnRate: rate },
]).flat();
const savings = (y: any) => y.rrspBalance + y.tfsaBalance + y.nonRegBalance + y.cashBalance;

describe('backtestPlan', () => {
  it('gives back the plan itself when history returned what the plan assumes', () => {
    const result = backtestPlan(plan, { historicalReturns: flat(0.05) });
    const real = inTodaysDollars(runCashFlowProjection(plan), plan.inflationRate).filter((y) => y.age >= 60);
    expect(result.numWindows).toBe(55 - 31 + 1);
    expect(result.windows[3].balanceByYear.map((y) => y.age)).toEqual(real.map((y) => y.age));
    result.windows[3].balanceByYear.forEach((y, i) => expect(Math.abs(y.balance - savings(real[i]))).toBeLessThan(1));
  });

  it('ranks the window that starts with a crash last, and says when it runs short', () => {
    const history = flat(0.04).map((r) => (r.year >= 1980 && r.year <= 1984 ? { ...r, returnRate: -0.25 } : r));
    const result = backtestPlan({ ...plan, annualExpenses: 95_000 }, { historicalReturns: history });
    expect(result.worstCase!.startYear).toBeGreaterThanOrEqual(1976);
    expect(result.worstCase!.startYear).toBeLessThanOrEqual(1981);
    expect(result.worstCase!.success).toBe(false);
    expect(result.worstCase!.firstShortfallAge).toBeGreaterThan(60);
    expect(result.successRate).toBeLessThan(100);
  });

  it('uses average returns past the record, and answers nothing without one', () => {
    const short = backtestPlan(plan, { historicalReturns: flat(0.05, 2000, 2010) });
    expect(short.dataConstrained).toBe(true);
    expect(short.numWindows).toBe(1);
    expect(short.windows[0].balanceByYear).toHaveLength(31);
    expect(backtestPlan(plan, { historicalReturns: [] }).numWindows).toBe(0);
  });
});

describe('guardrailsOnPlan', () => {
  it('follows the plan until a guardrail is met when markets do as expected', () => {
    const result = guardrailsOnPlan(plan, { stdDevReturn: 0 });
    const real = inTodaysDollars(runCashFlowProjection(plan), plan.inflationRate).filter((y) => y.age >= 60);
    const first = result.years.findIndex((y) => y.guardrailAction !== 'none');
    const until = first === -1 ? real.length : first;
    expect(until).toBeGreaterThan(0);
    for (let i = 0; i < until; i++) expect(Math.abs(result.years[i].portfolioBalance - savings(real[i]))).toBeLessThan(5);
  });

  it('cuts by a tenth when a year takes too much, and is the same each time', () => {
    const tight = { ...plan, annualExpenses: 105_000 };
    const result = guardrailsOnPlan(tight);
    const cut = result.years.find((y) => y.guardrailAction === 'cut' && y.portfolioBalance > 0)!;
    expect(cut.withdrawal / cut.planned).toBeCloseTo(0.9, 3);
    expect(guardrailsOnPlan(tight)).toEqual(result);
  });
});

describe('successWith', () => {
  it('falls as spending rises, and keeps spending before retirement as it is', () => {
    const [less, same, more_] = [0.7, 1, 1.4].map((spendingShare) => successWith(plan, { equityFraction: 0.6, spendingShare, trials: 150 }));
    expect(less).toBeGreaterThan(same);
    expect(same).toBeGreaterThan(more_);
    const more = runCashFlowProjection(withRetirementSpending({ ...plan, spendingPhases: [{ fromAge: 75, factor: 0.8 }] }, 1.1));
    const factorAt = (age: number) => more.find((y) => y.age === age)!.spendingFactor;
    expect([factorAt(55), factorAt(60), factorAt(80)].map((f) => Number(f!.toFixed(2)))).toEqual([1, 1.1, 0.88]);
  });
});

describe('compareRetirementAges', () => {
  it('moves only that person: pay stops, and a pension never starts sooner', () => {
    const early = withRetirementAge(plan, 'a', 55);
    expect(early.retirementAge).toBe(55);
    expect(early.memberIncomeSources![0].endAge).toBe(55);
    expect(early.memberIncomeSources![1].startAge).toBe(60);
    expect(early.memberIncomeSources![2]).toEqual(plan.memberIncomeSources![2]);
    const late = withRetirementAge(plan, 'a', 63);
    expect([late.memberIncomeSources![0].endAge, late.memberIncomeSources![1].startAge]).toEqual([63, 63]);
    const past = { ...plan, memberIncomeSources: [{ memberId: 'a', type: 'Employment', annualAmount: 1, endAge: 64 }] };
    expect(withRetirementAge(past, 'a', 55).memberIncomeSources![0].endAge).toBe(54);
    expect(withRetirementAge(plan, 'b', 55).members![1].retirementAge).toBe(55);
    expect(withRetirementAge(plan, 'b', 55).retirementAge).toBe(60);
  });

  it('matches the plan at its own age, in today\'s dollars, and says when an age runs short', () => {
    const [soon, same] = compareRetirementAges(plan, 'a', [51, 60]);
    const own = inTodaysDollars(runCashFlowProjection(plan), plan.inflationRate);
    expect(same.finalNetWorth).toBe(own.at(-1)!.totalNetWorth);
    expect(same.firstShortfallAge).toBeNull();
    expect(soon.firstShortfallAge).toBeGreaterThan(51);
  });
});

describe('rates set on single accounts', () => {
  const retired: CashFlowInput = { ...plan, currentAge: 65, retirementAge: 60, members: undefined, memberIncomeSources: undefined, liabilities: undefined, annualExpenses: 45_000 };
  const ownRates = (rate: number) => ({ rrspReturnRate: rate, tfsaReturnRate: rate, nonRegReturnRate: rate });
  const history = flat(0.04).map((r) => (r.year % 7 === 0 ? { ...r, returnRate: -0.1 } : r));

  it('do not touch a past market, which is one mix for every account', () => {
    const without = backtestPlan(retired, { historicalReturns: history });
    expect(without.windows[0].finalBalance).toBeGreaterThan(0);
    expect(backtestPlan({ ...retired, ...ownRates(0.02) }, { historicalReturns: history })).toEqual(without);
    expect(backtestPlan({ ...retired, rrspReturnRate: 0.08 }, { historicalReturns: history })).toEqual(without);

    const drawn = { historicalReturns: [0.08, -0.1, 0.12, 0.03], trials: 50, seed: 3 };
    expect(runHistoricalBootstrapSimulation({ ...plan, ...ownRates(0.09), ...drawn }))
      .toEqual(runHistoricalBootstrapSimulation({ ...plan, ...drawn }));

    const cell = { equityFraction: 0.6, spendingShare: 1.3, trials: 100 };
    expect(successWith({ ...plan, ...ownRates(0.09) }, cell)).toBe(successWith(plan, cell));
  });

  it('count until retirement in a backtest, so it starts from what the plan has saved by then', () => {
    const own = { ...plan, ...ownRates(0.07) };
    // Every account returns 7% before and after, so the plan and the backtest are the same.
    const result = backtestPlan(own, { historicalReturns: flat(0.07) });
    const real = inTodaysDollars(runCashFlowProjection(own), own.inflationRate).filter((y) => y.age >= 60);
    result.windows[0].balanceByYear.forEach((y, i) => expect(Math.abs(y.balance - savings(real[i]))).toBeLessThan(1));
  });

  it('move with made-up markets, which are the plan\'s own returns going up and down', () => {
    const own = { ...plan, ...ownRates(0.07), trials: 60, seed: 5 };
    const median = (input: typeof own) => runMonteCarloSimulation(input).distributionByYear.at(-1)!.median;
    expect(median(own)).toBeGreaterThan(median({ ...own, ...ownRates(0.03) }));
  });
});

describe('marketRuns', () => {
  const returns = marketTrials({ ...plan, trials: 25, seed: 5 });

  it('counts the markets the plan lasts in, and leaves out the ones skipped', () => {
    const seen: number[] = [];
    let lasted = 0;
    const count = finish(marketRuns(plan, { returns }, ({ index, years, shortfallIndex }) => {
      seen.push(index);
      expect(years).toHaveLength(41);
      if (shortfallIndex === -1) lasted++;
    }, (index) => index % 2 === 1));
    expect(seen).toEqual(returns.map((_, i) => i).filter((i) => i % 2 === 0));
    expect(count).toBe(lasted);
  });

  it('pauses every ten runs', () => {
    expect([...marketRuns(plan, { returns })]).toHaveLength(2);
  });
});
