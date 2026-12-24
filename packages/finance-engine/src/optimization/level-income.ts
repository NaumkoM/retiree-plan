/**
 * What steady income can we count on?
 *
 * Finds the most a household can have to spend after tax, the same amount in today's dollars in
 * every retirement year, that its savings still pay for in a given share of the market trials
 * (ADR 0020). Debt payments come out of it.
 */
import type { ProjectionYear } from '@retiree-plan/shared';
import { firstShortfallYearIndex, prepareProjection, runCashFlowProjection, type CashFlowInput } from '../projection/cash-flow.js';
import { marketTrials } from '../simulation/monte-carlo.js';
import { outcomeOf, planYears, realFactor, type PlanYear } from './plan-outcome.js';

/** Amounts are found to the nearest step, rounded down, in today's dollars. */
const STEP = 100;
const HIGHEST = 100_000_000;
const DEFAULT_CHANCE = 0.95;
/** More than a simulation runs: only the worst twentieth decide the answer. */
const DEFAULT_TRIALS = 3000;
/** Asking again about an unchanged plan gives the same answer. */
const DEFAULT_SEED = 42;
/** Trials between pauses, a small fraction of a second's work. */
const BATCH = 10;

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
 * The highest amount that lasts in `chance` of the markets, or null when not even zero does. A
 * market that pays for one amount pays for every lower one, so each is run only for amounts it
 * hasn't settled yet. `guess` works best a little above the answer.
 */
function* highestAmount(livingOn: (perYear: number) => CashFlowInput, markets: number[][], chance: number, guess: number): Generator<void, number | null> {
  const allowed = markets.length - Math.ceil(markets.length * chance - 1e-9);
  const lasted = markets.map(() => -1);
  const failed = markets.map(() => Infinity);
  const works = function* (perYear: number): Generator<void, boolean> {
    const runPlan = prepareProjection(livingOn(perYear));
    let ran = 0;
    for (let t = 0; t < markets.length; t++) {
      if (failed[t] <= perYear || lasted[t] >= perYear) continue;
      if (firstShortfallYearIndex(runPlan(markets[t])) === -1) lasted[t] = perYear;
      else failed[t] = perYear;
      if (++ran % BATCH === 0) yield;
    }
    return failed.filter((amount) => amount <= perYear).length <= allowed;
  };

  let low = 0;
  let high = Math.ceil(guess / STEP) * STEP;
  while (high < HIGHEST && (yield* works(high))) {
    low = high;
    high = Math.ceil((high * 1.25) / STEP) * STEP;
  }
  if (low === 0 && !(yield* works(0))) return null;
  while (high - low > STEP) {
    const middle = low + Math.round((high - low) / 2 / STEP) * STEP;
    if (yield* works(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/** Runs a plan through every market: how many it lasts in, and what its spending rules do. */
function* everyMarket(input: CashFlowInput, markets: number[][], fromAge: number): Generator<void, { lasted: number; outcome: SpendingRulesOutcome }> {
  const runPlan = prepareProjection(input);
  const tally = new RulesTally(input, fromAge, markets.length);
  let lasted = 0;
  for (let t = 0; t < markets.length; t++) {
    const years = runPlan(markets[t]);
    if (firstShortfallYearIndex(years) === -1) lasted++;
    tally.add(years);
    if ((t + 1) % BATCH === 0) yield;
  }
  return { lasted, outcome: tally.result() };
}

/** The plan spending `perYear` from an age on, with its debt payments still to pay as well. */
function withSpendingFrom(plan: CashFlowInput, fromAge: number, perYear: number): CashFlowInput {
  const { retirementIncome: _, ...rest } = plan;
  const before = plan.expenseEntries?.length ? plan.expenseEntries : [{ annualAmount: plan.annualExpenses }];
  return {
    ...rest,
    flexSpendingEnabled: false,
    expenseEntries: [
      ...before.map((e) => ({ ...e, endAge: Math.min(e.endAge ?? plan.endAge, fromAge - 1) })),
      { annualAmount: perYear, startAge: fromAge },
    ],
    spendingPhases: [...(plan.spendingPhases ?? []).filter((p) => p.fromAge < fromAge), { fromAge, factor: 1 }],
  };
}

/** Finds the highest level retirement income that lasts in `chance` of the market trials. */
export function findLevelIncome(plan: CashFlowInput, options: LevelIncomeOptions = {}): LevelIncomeResult {
  const search = levelIncomeSearch(plan, options);
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}

/** The same search, pausing between batches so that a server can answer someone else meanwhile. */
export function* levelIncomeSearch(plan: CashFlowInput, options: LevelIncomeOptions = {}): Generator<void, LevelIncomeResult> {
  const chance = options.chance ?? DEFAULT_CHANCE;
  const trials = options.trials ?? DEFAULT_TRIALS;
  const fromAge = Math.max(plan.currentAge, plan.retirementAge);
  // The amount is the answer here, so nothing else may move it from year to year.
  const livingOn = (perYear: number): CashFlowInput =>
    options.debtPayments === 'on-top'
      ? withSpendingFrom(plan, fromAge, perYear)
      : { ...plan, flexSpendingEnabled: false, retirementIncome: perYear };

  const markets = marketTrials({ ...plan, trials, stdDevReturn: options.stdDevReturn, seed: options.seed ?? DEFAULT_SEED });

  const planned = runCashFlowProjection(plan).find((y) => y.age === fromAge);
  const plannedPerYear = planned ? Math.round((options.debtPayments === 'on-top' ? planned.livingExpenses ?? 0 : planned.expenses) * realFactor(plan, fromAge)) : 0;
  const answer = { fromAge, chance, trials, plannedPerYear };

  // A tenth of the trials says roughly where the answer is, which saves most of the work.
  const rough = yield* highestAmount(livingOn, markets.slice(0, Math.ceil(trials / 10)), chance, Math.max(STEP, plannedPerYear));
  let perYear = yield* highestAmount(livingOn, markets, chance, Math.max(STEP, rough ?? 0) * 1.1);
  const none = { ...answer, perYear: null, rules: null, years: [], retirementTax: 0, afterTaxEstate: 0 };
  if (perYear == null) return none;

  let rules: SpendingRulesOutcome | null = null;
  if (plan.spendingRules) {
    // A cut depends on savings, so spending a little more can bring one sooner and make a market
    // last that a little less does not. The answer is therefore checked in every market.
    while (perYear > 0) {
      const amount = perYear;
      const { lasted, outcome } = yield* everyMarket(livingOn(amount), markets, fromAge);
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
