/**
 * Three ways to stress a household's own plan, each running the same projection as every other
 * page: past markets, spending that adapts to markets, and other spending and stock levels.
 */
import type { ProjectionYear } from '@retiree-plan/shared';
import { firstShortfallYearIndex, prepareProjection, resolveReturnRate, runCashFlowProjection, type CashFlowInput } from '../projection/cash-flow.js';
import { inTodaysDollars } from '../projection/todays-dollars.js';
import { mulberry32, normalRandom, runMonteCarloSimulation } from './monte-carlo.js';

/** Every account together, before debts. */
const savingsOf = (y: ProjectionYear) => y.rrspBalance + y.tfsaBalance + y.nonRegBalance + (y.cashBalance ?? 0);
const retiredFrom = (plan: CashFlowInput) => Math.max(plan.currentAge, plan.retirementAge);

// ─── Past markets ────────────────────────────────────────────────────────────

export interface HistoricalReturnRow {
  year: number;
  asset: string;
  returnRate: number;
}

export interface BacktestWindow {
  startYear: number;
  success: boolean;
  /** First age the plan can't pay for, or null. */
  firstShortfallAge: number | null;
  finalBalance: number;
  /** Savings from retirement on, in today's dollars. */
  balanceByYear: { year: number; age: number; balance: number }[];
}

export interface PlanBacktest {
  /** Percent of windows in which every year is paid for. */
  successRate: number;
  numWindows: number;
  windows: BacktestWindow[];
  worstCase: BacktestWindow | null;
  bestCase: BacktestWindow | null;
  firstYear: number | null;
  lastYear: number | null;
  /** True when retirement is longer than the record; the years past it use average returns. */
  dataConstrained: boolean;
}

/**
 * Retires the plan into each past market in turn. Returns before retirement are the plan's own;
 * from retirement on they are the record's, starting at each year that leaves enough of it.
 */
export function backtestPlan(
  plan: CashFlowInput,
  options: { historicalReturns: readonly HistoricalReturnRow[]; equityFraction?: number },
): PlanBacktest {
  const stocks = options.equityFraction ?? 0.6;
  const series = (asset: string) =>
    new Map(options.historicalReturns.filter((r) => r.asset === asset).map((r) => [r.year, r.returnRate]));
  const [equity, bonds] = [series('TSX'), series('CA_BOND')];
  const blended = new Map(
    [...equity].filter(([year]) => bonds.has(year)).map(([year, r]) => [year, stocks * r + (1 - stocks) * bonds.get(year)!]),
  );
  const recorded = [...blended.keys()].sort((a, b) => a - b);
  if (!recorded.length) {
    return {
      successRate: 0, numWindows: 0, windows: [], worstCase: null, bestCase: null,
      firstYear: null, lastYear: null, dataConstrained: false,
    };
  }
  const [firstYear, lastYear] = [recorded[0], recorded[recorded.length - 1]];
  const average = [...blended.values()].reduce((sum, r) => sum + r, 0) / blended.size;
  const from = retiredFrom(plan);
  const retiredYears = Math.max(1, plan.endAge - from + 1);
  const dataConstrained = retiredYears > lastYear - firstYear + 1;
  const lastStart = dataConstrained ? firstYear : lastYear - retiredYears + 1;

  const runPlan = prepareProjection(plan);
  const windows = Array.from({ length: lastStart - firstYear + 1 }, (_, i): BacktestWindow => {
    const startYear = firstYear + i;
    const projection = runPlan(Array.from({ length: plan.endAge - plan.currentAge + 1 }, (_, y) => {
      const age = plan.currentAge + y;
      return age < from
        ? resolveReturnRate(age, plan.nominalReturnRate, plan.glidePathSteps)
        : blended.get(startYear + age - from) ?? average;
    }));
    const short = firstShortfallYearIndex(projection);
    const balanceByYear = inTodaysDollars(
      projection.map((y) => ({ year: y.year, age: y.age, balance: savingsOf(y) })), plan.inflationRate,
    ).filter((y) => y.age >= from);
    return {
      startYear,
      success: short === -1,
      firstShortfallAge: short === -1 ? null : projection[short].age,
      finalBalance: balanceByYear.at(-1)?.balance ?? 0,
      balanceByYear,
    };
  });

  // Running short sooner is worse; between two that last, the smaller end balance is.
  const ranked = [...windows].sort(
    (a, b) => (a.firstShortfallAge ?? Infinity) === (b.firstShortfallAge ?? Infinity)
      ? a.finalBalance - b.finalBalance
      : (a.firstShortfallAge ?? Infinity) - (b.firstShortfallAge ?? Infinity),
  );
  return {
    successRate: Math.round((windows.filter((w) => w.success).length / windows.length) * 1000) / 10,
    numWindows: windows.length,
    windows,
    worstCase: ranked[0],
    bestCase: ranked[ranked.length - 1],
    firstYear,
    lastYear,
    dataConstrained,
  };
}

// ─── Spending that adapts (Guyton-Klinger) ───────────────────────────────────

/** Taking more than this share of savings in a year cuts the withdrawal; less raises it. */
const UPPER_GUARDRAIL = 0.07;
const LOWER_GUARDRAIL = 0.04;
const GUARDRAIL_STEP = 0.1;
/** A raise also needs savings this far above where retirement started, after inflation. */
const HEALTHY = 1.2;

export interface GuardrailYear {
  year: number;
  age: number;
  /** Savings at the end of the year. */
  portfolioBalance: number;
  /** What the plan takes out, and what is taken after the guardrails. */
  planned: number;
  withdrawal: number;
  withdrawalRate: number;
  guardrailAction: 'cut' | 'increase' | 'none';
}

/** Amounts are in today's dollars. */
export interface PlanGuardrails {
  years: GuardrailYear[];
  /** Whether every year's withdrawal could be paid. */
  portfolioSurvived: boolean;
  startingPortfolio: number;
  initialWithdrawal: number;
  finalPortfolio: number;
  totalWithdrawn: number;
}

/**
 * Takes the plan's own withdrawals out of its savings from retirement on, through one made-up
 * run of markets, cutting or raising each by a tenth when it is a large or small share of what
 * is left. With no volatility and no guardrail met, it gives back the plan itself.
 */
export function guardrailsOnPlan(plan: CashFlowInput, options: { stdDevReturn?: number; seed?: number } = {}): PlanGuardrails {
  const stdDev = options.stdDevReturn ?? 0.12;
  const rand = mulberry32(options.seed ?? 42);
  const projection = runCashFlowProjection(plan);
  const start = Math.max(0, projection.findIndex((y) => y.age >= retiredFrom(plan)));
  const before = projection[start - 1];
  const opening = before
    ? savingsOf(before)
    : plan.rrspBalance + plan.tfsaBalance + plan.nonRegBalance + (plan.cashBalance ?? 0);
  const deflator = (index: number) => Math.pow(1 + plan.inflationRate, -index);

  let portfolio = opening;
  let planned = opening;
  let plannedCash = before ? before.cashBalance ?? 0 : plan.cashBalance ?? 0;
  let survived = true;
  const years = projection.slice(start).map((y, i): GuardrailYear => {
    // What leaves savings this year; below zero when more comes in than goes out.
    const taken = y.rrspWithdrawal + y.tfsaWithdrawal + y.nonRegWithdrawal + (y.cashWithdrawal ?? 0)
      - (y.surplusToNonReg ?? 0) - (y.surplusToCash ?? 0) - (y.loanRepaidFromSavings ?? 0) - (y.propertySaleProceeds ?? 0);
    const growth = planned > 0 ? (savingsOf(y) + taken - planned) / planned : 0;
    const invested = planned > 0 ? 1 - plannedCash / planned : 0;
    planned = savingsOf(y);
    plannedCash = y.cashBalance ?? 0;

    const surprise = normalRandom(rand, 0, stdDev) * invested;
    const rate = portfolio > 0 && taken > 0 ? taken / portfolio : 0;
    let guardrailAction: GuardrailYear['guardrailAction'] = 'none';
    if (i > 0 && rate > UPPER_GUARDRAIL) guardrailAction = 'cut';
    else if (i > 0 && rate > 0 && rate < LOWER_GUARDRAIL && portfolio * deflator(i) > opening * HEALTHY) guardrailAction = 'increase';
    const wanted = guardrailAction === 'cut' ? taken * (1 - GUARDRAIL_STEP)
      : guardrailAction === 'increase' ? taken * (1 + GUARDRAIL_STEP) : taken;

    const available = portfolio * Math.max(0, 1 + growth + surprise);
    const withdrawal = Math.min(wanted, available);
    // The plan's own unpaid spending counts too: its withdrawals stop at what it has.
    if (wanted - withdrawal > 1 || y.netCashFlow < -1) survived = false;
    const withdrawalRate = portfolio > 0 ? Math.max(0, withdrawal) / portfolio : 0;
    portfolio = available - withdrawal;

    const real = (n: number) => Math.round(n * deflator(start + i));
    return {
      year: y.year,
      age: y.age,
      portfolioBalance: real(portfolio),
      planned: real(Math.max(0, taken)),
      withdrawal: real(Math.max(0, withdrawal)),
      withdrawalRate,
      guardrailAction,
    };
  });
  return {
    years,
    portfolioSurvived: survived,
    startingPortfolio: Math.round(opening * deflator(Math.max(0, start - 1))),
    initialWithdrawal: years[0]?.planned ?? 0,
    finalPortfolio: years.at(-1)?.portfolioBalance ?? 0,
    totalWithdrawn: years.reduce((sum, y) => sum + y.withdrawal, 0),
  };
}

// ─── Other spending and stock levels ─────────────────────────────────────────

/** Yearly return and volatility assumed for all stocks and for all bonds. */
export const MARKET_ASSUMPTIONS = {
  stocks: { returnRate: 0.07, stdDev: 0.16 },
  bonds: { returnRate: 0.03, stdDev: 0.05 },
} as const;

/** The plan with everything spent from retirement on multiplied by `share`. */
export function withRetirementSpending(plan: CashFlowInput, share: number): CashFlowInput {
  const from = retiredFrom(plan);
  const phases = [...(plan.spendingPhases ?? [])].sort((a, b) => a.fromAge - b.fromAge);
  const inEffect = phases.filter((p) => p.fromAge <= from).at(-1)?.factor ?? 1;
  return {
    ...plan,
    spendingPhases: [
      ...phases.filter((p) => p.fromAge < from),
      { fromAge: from, factor: inEffect * share },
      ...phases.filter((p) => p.fromAge > from).map((p) => ({ ...p, factor: p.factor * share })),
    ],
  };
}

/**
 * How often the plan is paid for, in percent, with other retirement spending and one share of
 * stocks. Every account, cash aside, holds that mix from today on, so rates set on accounts are
 * left out.
 */
export function successWith(
  plan: CashFlowInput,
  options: { equityFraction: number; spendingShare: number; trials?: number; seed?: number },
): number {
  const { stocks, bonds } = MARKET_ASSUMPTIONS;
  const mix = (field: 'returnRate' | 'stdDev') =>
    options.equityFraction * stocks[field] + (1 - options.equityFraction) * bonds[field];
  const { rrspReturnRate: _r, tfsaReturnRate: _t, nonRegReturnRate: _n, glidePathSteps: _g, ...rest } = plan;
  const { successRate } = runMonteCarloSimulation({
    ...withRetirementSpending({ ...rest, nominalReturnRate: mix('returnRate') }, options.spendingShare),
    stdDevReturn: mix('stdDev'),
    trials: options.trials ?? 200,
    seed: options.seed ?? 42,
  });
  return Math.round(successRate * 1000) / 10;
}
