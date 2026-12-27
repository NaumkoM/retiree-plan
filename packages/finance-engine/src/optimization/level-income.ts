/**
 * What steady income can we count on?
 *
 * Finds the most a household can have to spend after tax, the same amount in today's dollars in
 * every retirement year, that its savings still pay for in a given share of the market trials
 * (ADR 0020). Debt payments come out of it.
 */
import type { ProjectionYear } from '@retiree-plan/shared';
import { runCashFlowProjection, type CashFlowInput } from '../projection/cash-flow.js';
import { retiredFrom, withLevelIncome, withLivingCosts } from '../projection/retirement-spending.js';
import { marketRuns, marketTrials } from '../simulation/markets.js';
import { outcomeOf, planYears, realFactor, type PlanYear } from './plan-outcome.js';

/** Amounts are found to the nearest step, rounded down, in today's dollars. */
const STEP = 100;
const HIGHEST = 100_000_000;
/** Markets settled together before looking at how many failed. */
const GROUP = 25;
/** Share of the markets that have to last in a row, hardest first, before the easier ones are taken to last. */
const ROW_ON_THE_WAY = 0.05;
const ROW_FOR_THE_ANSWER = 0.25;
const DEFAULT_CHANCE = 0.95;
/** More than a simulation runs: only the worst twentieth decide the answer. */
const DEFAULT_TRIALS = 3000;
/** Asking again about an unchanged plan gives the same answer. */
const DEFAULT_SEED = 42;

export interface LevelIncomeOptions {
  /** Share of the market trials the income has to last in. Default 0.95. */
  chance?: number;
  trials?: number;
  stdDevReturn?: number;
  seed?: number;
  /**
   * Whether the income includes what goes to debt payments (default), or is what is left to live on
   * after them. Compare ways of paying a debt down (ADR 0021) on what is left: otherwise the plan
   * that pays the most interest looks best.
   */
  debtPayments?: 'included' | 'on-top';
}

/** Every amount is in today's dollars. */
export interface LevelIncomeResult {
  /** The primary member's age the income starts at: retirement, or now if already retired. */
  fromAge: number;
  chance: number;
  trials: number;
  /** Yearly income after tax, on the basis `debtPayments` asks for, or null when the plan falls short too often before any of it is spent. */
  perYear: number | null;
  /** What the plan itself spends in the first of those years, on the same basis as `perYear`. */
  plannedPerYear: number;
  /**
   * How the plan's spending rules play out across the trials (ADR 0022). Null when the plan has none
   * or there is no income. `perYear` is then the full amount, before either rule cuts it.
   */
  rules: SpendingRulesOutcome | null;
  /** Every retirement year at the plan's own returns, living on this income. Empty when there is none. */
  years: PlanYear[];
  /** Tax over those years, and what is left at the end after the final tax bill. */
  retirementTax: number;
  afterTaxEstate: number;
}

/** What a share of the trials spend in one year or less, in today's dollars. */
export interface SpendingRange {
  /** A tenth of the markets leave this or less. */
  poor: number;
  middle: number;
  /** Nine tenths of the markets leave this or less. */
  good: number;
}

export interface SpendingRulesOutcome {
  /** Share of the trials in which the bad-market cut applies in at least one year. */
  marketsWithCut: number;
  /** Share of retirement years it applies in, over all the trials. */
  yearsWithCut: number;
  /** Among trials with a cut, the number of years it applies in the middle one. */
  typicalYearsCut: number;
  byAge: {
    age: number;
    /** Share of the trials spending less this year because savings are low. */
    cutShare: number;
    /** Spending with debt payments, and what is left to live on after them. */
    spending: SpendingRange;
    living: SpendingRange;
  }[];
}

/** Each retirement year's spending over the trials. */
class RulesTally {
  private readonly ages: { cut: number; spending: Float64Array; living: Float64Array }[];
  private readonly yearsCut: number[] = [];

  constructor(private readonly plan: CashFlowInput, private readonly fromAge: number, private readonly trials: number) {
    this.ages = Array.from({ length: plan.endAge - fromAge + 1 }, () => ({
      cut: 0, spending: new Float64Array(trials), living: new Float64Array(trials),
    }));
  }

  add(years: ProjectionYear[]): void {
    const trial = this.yearsCut.length;
    let yearsCut = 0;
    for (const y of years) {
      if (y.age < this.fromAge) continue;
      const at = this.ages[y.age - this.fromAge];
      const real = realFactor(this.plan, y.age);
      if (y.spendingCutForMarkets) {
        yearsCut++;
        at.cut++;
      }
      at.spending[trial] = y.expenses * real;
      at.living[trial] = (y.livingExpenses ?? 0) * real;
    }
    this.yearsCut.push(yearsCut);
  }

  result(): SpendingRulesOutcome {
    const range = (amounts: Float64Array): SpendingRange => {
      const sorted = amounts.slice().sort();
      const at = (share: number) => Math.round(sorted[Math.ceil(sorted.length * share) - 1]);
      return { poor: at(0.1), middle: at(0.5), good: at(0.9) };
    };
    const cut = this.yearsCut.filter((n) => n > 0).sort((a, b) => a - b);
    return {
      marketsWithCut: cut.length / this.trials,
      yearsWithCut: cut.reduce((sum, n) => sum + n, 0) / (this.trials * this.ages.length),
      typicalYearsCut: cut.length ? cut[Math.ceil(cut.length / 2) - 1] : 0,
      byAge: this.ages.map(({ cut: times, spending, living }, i) => ({
        age: this.fromAge + i, cutShare: times / this.trials, spending: range(spending), living: range(living),
      })),
    };
  }
}

/**
 * The markets with the hardest first: those whose returns, by a simple sum without tax or accounts,
 * could pay for the least a year from `fromAge` on without running out. The sum only decides the order. `plan` is run once at
 * its own returns for what comes in each year besides savings.
 */
function hardestFirst(plan: CashFlowInput, fromAge: number, markets: number[][]): number[][] {
  const inflows = runCashFlowProjection(plan).map((y) => realFactor(plan, y.age) * (y.age < fromAge
    ? (y.rrspContributionYear ?? 0) + (y.tfsaContributionYear ?? 0) + (y.surplusToNonReg ?? 0) + (y.surplusToCash ?? 0)
      - y.rrspWithdrawal - y.tfsaWithdrawal - y.nonRegWithdrawal - (y.cashWithdrawal ?? 0)
    : y.employmentIncome + y.cppIncome + y.oasIncome));
  const retiredAt = fromAge - plan.currentAge;
  const pays = (returns: number[]): number => {
    let worth = plan.rrspBalance + plan.tfsaBalance + plan.nonRegBalance + (plan.cashBalance ?? 0);
    let yearsPaid = 0;
    let growth = 1;
    let least = Infinity;
    returns.forEach((rate, i) => {
      // A year that loses everything would divide by zero; nothing after it matters.
      growth *= Math.max(0.01, 1 + rate) / (1 + plan.inflationRate);
      worth += inflows[i] / growth;
      if (i < retiredAt) return;
      yearsPaid += 1 / growth;
      least = Math.min(least, worth / yearsPaid);
    });
    return least;
  };
  return markets.map((returns) => ({ returns, pays: pays(returns) })).sort((a, b) => a.pays - b.pays).map((m) => m.returns);
}

/**
 * The highest amount that lasts in `chance` of the markets, or null when not even zero does.
 *
 * `markets` come hardest first. A market that pays for one amount pays for every lower one, so each
 * is run only for amounts it hasn't settled yet. An amount fails as soon as too many markets have
 * failed, and lasts once enough markets in a row have paid for it: the easier ones after them are
 * not run. Because the order is only close to right, the answer itself has to pass a much longer row
 * than the amounts tried on the way.
 */
function highestAmount(livingOn: (perYear: number) => CashFlowInput, markets: number[][], chance: number, planned: number): number | null {
  const allowed = markets.length - Math.ceil(markets.length * chance - 1e-9);
  const lasted = markets.map(() => -1);
  const failed = markets.map(() => Infinity);
  const settle = (perYear: number, from: number, until: number): void => {
    marketRuns(livingOn(perYear), { returns: markets.slice(from, until) }, ({ index, shortfallIndex }) => {
      if (shortfallIndex === -1) lasted[from + index] = perYear;
      else failed[from + index] = perYear;
    }, (index) => failed[from + index] <= perYear || lasted[from + index] >= perYear);
  };
  const tooManyFailed = (perYear: number) => failed.reduce((n, amount) => n + (amount <= perYear ? 1 : 0), 0) > allowed;
  const works = (row: number) => (perYear: number): boolean => {
    let inARow = 0;
    for (let from = 0; from < markets.length && inARow < markets.length * row; from += GROUP) {
      if (tooManyFailed(perYear)) return false;
      const until = Math.min(markets.length, from + GROUP);
      settle(perYear, from, until);
      for (let i = from; i < until; i++) inARow = failed[i] > perYear ? inARow + 1 : 0;
    }
    return !tooManyFailed(perYear);
  };
  /** Narrows down where `test` turns false, from a first guess and a first step. */
  const search = (test: (perYear: number) => boolean, guess: number, step: number): number | null => {
    let low = -STEP;
    let high = Infinity;
    let at = Math.max(0, Math.round(guess / STEP) * STEP);
    let reach = Math.max(STEP, Math.round(step / STEP) * STEP);
    while (high - low > STEP) {
      if (test(at)) low = at;
      else high = at;
      if (low >= HIGHEST) break;
      if (high === Infinity) at = low + reach;
      else if (low < 0) at = Math.max(0, high - reach);
      else at = low + Math.round((high - low) / 2 / STEP) * STEP;
      reach *= 2;
    }
    return low < 0 ? null : low;
  };

  // The answer is about what the market at the edge pays for, so ask a few around it first.
  const edge = Math.min(allowed, markets.length - 1);
  const around: number[] = [];
  let guess = planned;
  for (const offset of [0, -0.1, 0.1, -0.2, 0.2]) {
    const i = Math.min(markets.length - 1, Math.max(0, Math.round(edge * (1 + offset))));
    const amount = search((perYear) => {
      settle(perYear, i, i + 1);
      return failed[i] > perYear;
    }, guess, guess / 8);
    around.push(amount ?? 0);
    guess = amount ?? guess;
  }
  around.sort((a, b) => a - b);
  let amount = search(works(ROW_ON_THE_WAY), around[2], around[2] / 100);
  while (amount != null && !works(ROW_FOR_THE_ANSWER)(amount)) {
    amount = search(works(ROW_ON_THE_WAY), amount - STEP, STEP);
  }
  return amount;
}

/** Runs a plan through every market: how many it lasts in, and what its spending rules do. */
function everyMarket(input: CashFlowInput, markets: number[][], fromAge: number): { lasted: number; outcome: SpendingRulesOutcome } {
  const tally = new RulesTally(input, fromAge, markets.length);
  const lasted = marketRuns(input, { returns: markets }, ({ years }) => tally.add(years));
  return { lasted, outcome: tally.result() };
}

/** Finds the highest level retirement income that lasts in `chance` of the market trials. */
export function findLevelIncome(plan: CashFlowInput, options: LevelIncomeOptions = {}): LevelIncomeResult {
  const chance = options.chance ?? DEFAULT_CHANCE;
  const trials = options.trials ?? DEFAULT_TRIALS;
  const fromAge = retiredFrom(plan);
  // The amount is the answer here, so nothing else may move it from year to year.
  const livingOn = (perYear: number): CashFlowInput =>
    options.debtPayments === 'on-top'
      ? withLivingCosts(plan, fromAge, perYear)
      : withLevelIncome(plan, perYear);

  const markets = marketTrials({ ...plan, trials, stdDevReturn: options.stdDevReturn, seed: options.seed ?? DEFAULT_SEED });

  const planned = runCashFlowProjection(plan).find((y) => y.age === fromAge);
  const plannedPerYear = planned ? Math.round((options.debtPayments === 'on-top' ? planned.livingExpenses ?? 0 : planned.expenses) * realFactor(plan, fromAge)) : 0;
  const answer = { fromAge, chance, trials, plannedPerYear };

  let perYear = highestAmount(livingOn, hardestFirst(plan, fromAge, markets), chance, Math.max(STEP, plannedPerYear));
  const none = { ...answer, perYear: null, rules: null, years: [], retirementTax: 0, afterTaxEstate: 0 };
  if (perYear == null) return none;

  let rules: SpendingRulesOutcome | null = null;
  if (plan.spendingRules) {
    // A cut depends on savings, so spending a little more can bring one sooner and make a market
    // last that a little less does not. The answer is therefore checked in every market.
    while (perYear > 0) {
      const amount = perYear;
      const { lasted, outcome } = everyMarket(livingOn(amount), markets, fromAge);
      if (lasted >= Math.ceil(markets.length * chance - 1e-9)) {
        rules = outcome;
        break;
      }
      perYear = Math.max(0, amount - STEP);
    }
    if (!rules) return none;
  }

  const input = livingOn(perYear);
  const years = runCashFlowProjection(input);
  const retired = planYears(input, years).filter((y) => y.age >= fromAge);
  return {
    ...answer,
    perYear,
    rules,
    years: retired,
    retirementTax: retired.reduce((sum, y) => sum + y.tax, 0),
    afterTaxEstate: outcomeOf(input, years).afterTaxEstate,
  };
}
