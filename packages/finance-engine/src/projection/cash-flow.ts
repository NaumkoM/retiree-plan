import type { Province } from '@retiree-plan/shared';
import type { ProjectionYear } from '@retiree-plan/shared';
import { CAPITAL_GAINS_INCLUSION_RATE, CPP_RULES, governmentFigures, RRIF_MINIMUM_WITHDRAWAL, RRSP_RULES } from '@retiree-plan/shared';
import { calculateTaxOwed, type TaxResult } from '../tax/canadian-tax.js';
import { calculatePayrollContributions, type PayrollResult } from '../tax/payroll.js';
import { resolveTfsaAnnualLimit } from '../contributions/contribution-room.js';
import { calculateCppBenefit, calculateCppSurvivorPension, calculateOasBenefit, cppWorkFactor } from '../benefits/government.js';
import type { WithdrawalStrategyId, AccountBucket } from '@retiree-plan/shared';
import {
  openInvestmentLoan, sellForSpending, spendableFrom, stepInvestmentLoan,
  type InvestmentLoanState, type InvestmentLoanTerms, type LoanInvestment,
} from './investment-loan.js';

/**
 * A single income source with optional age-range bounds.
 * When startAge is omitted the source is active from the first year.
 * When endAge is omitted, work income (Employment, Self-Employment, or a
 * source with no `type`) stops at retirementAge - 1; every other type, such
 * as a pension or rental income, carries on to the end of the projection.
 */
export interface IncomeSourceEntry {
  annualAmount: number;
  /**
   * The household's income type, e.g. 'Employment' or 'Pension'. It decides
   * when a source with no endAge stops, whether it counts as pension income,
   * and whether CPP and EI come off it (Employment and Self-Employment only).
   * Omit it to keep the older behaviour of stopping at retirement.
   */
  type?: string;
  /** First age at which this income is active (inclusive). */
  startAge?: number;
  /** Last age at which this income is active (inclusive). */
  endAge?: number;
  /** Whether to inflate the amount year-over-year. Defaults to true. */
  indexToInflation?: boolean;
}

/**
 * A single expense entry with optional age-range bounds.
 * When startAge / endAge are omitted the expense is active for the
 * entire projection (all ages).
 */
export interface ExpenseEntry {
  annualAmount: number;
  /** First age at which this expense is active (inclusive). Defaults to 0. */
  startAge?: number;
  /** Last age at which this expense ends (inclusive). Defaults to endAge of projection. */
  endAge?: number;
  /** Whether to inflate the amount year-over-year. Defaults to true. */
  indexToInflation?: boolean;
}

/**
 * Money the household owes: a mortgage, an investment loan, a line of credit.
 * Amounts are nominal (not indexed to inflation). Each year interest is added
 * to the balance and the payment comes off it; payments are paid out of the
 * year's cash flow like any other spending.
 */
export interface LiabilityEntry {
  /** Label for display only. */
  name?: string;
  /** Amount owed today. */
  balance: number;
  /** Annual interest rate (decimal, e.g. 0.055). */
  interestRate: number;
  /**
   * Total paid per year (principal and interest). Omit for an interest-only
   * loan, such as many investment loans and lines of credit: only the
   * interest is paid until `payoffAge`.
   */
  annualPayment?: number;
  /**
   * Age (of the projection's primary member) in which whatever is still owed
   * is repaid in full. Omit to keep paying `annualPayment` until the balance
   * reaches zero, or, for an interest-only loan, to carry it to the end.
   */
  payoffAge?: number;
  /**
   * True when the interest is tax-deductible, such as money borrowed to
   * invest in a non-registered account. The interest paid then reduces
   * taxable income (and net income for the OAS clawback).
   */
  interestDeductible?: boolean;
  /**
   * Member who claims the deductible interest. When omitted it is shared
   * evenly between the members.
   */
  memberId?: string;
  /**
   * The non-registered account this money was borrowed to buy, and how the two are wound down
   * (ADR 0021). The loan then follows the markets, and `payoffAge` clears it by selling the account.
   */
  investment?: LoanInvestment;
}

interface LiabilityYear {
  payments: number;
  /** The part of payments that clears a debt early, on top of its regular payment. */
  payoffs: number;
  interest: number;
  deductibleInterest: number;
  deductibleByMember: Record<string, number>;
  balance: number;
}

/**
 * Advance every liability by one year: add the year's interest, take off the
 * payment, and repay what is left at `payoffAge`. Mutates `balances`.
 */
export function stepLiabilities(
  liabilities: LiabilityEntry[],
  balances: number[],
  age: number,
  memberIds: string[],
  /** Who shares deductible interest on a debt with no named member: the adults. */
  sharedBy: string[] = memberIds,
): LiabilityYear {
  let payments = 0;
  let payoffs = 0;
  let interestTotal = 0;
  let deductibleInterest = 0;
  const deductibleByMember: Record<string, number> = Object.fromEntries(memberIds.map((id) => [id, 0]));

  liabilities.forEach((debt, i) => {
    const balance = balances[i];
    if (!(balance > 0)) {
      balances[i] = 0;
      return;
    }
    const interest = balance * Math.max(0, debt.interestRate ?? 0);
    const owed = balance + interest;
    const regular = Math.min(debt.annualPayment != null ? Math.max(0, debt.annualPayment) : interest, owed);
    const payment = debt.payoffAge != null && age >= debt.payoffAge ? owed : regular;
    payoffs += payment - regular;
    balances[i] = owed - payment;
    payments += payment;
    // Interest is paid before principal, so the interest paid this year is
    // the smaller of the payment and the interest charged.
    const interestPaid = Math.min(payment, interest);
    interestTotal += interestPaid;
    if (debt.interestDeductible) {
      deductibleInterest += interestPaid;
      if (memberIds.length > 0) {
        if (debt.memberId && memberIds.includes(debt.memberId)) {
          deductibleByMember[debt.memberId] += interestPaid;
        } else {
          const claimants = sharedBy.filter((id) => memberIds.includes(id));
          const among = claimants.length ? claimants : memberIds;
          for (const id of among) deductibleByMember[id] += interestPaid / among.length;
        }
      }
    }
  });

  return {
    payments,
    payoffs,
    interest: interestTotal,
    deductibleInterest,
    deductibleByMember,
    balance: balances.reduce((s, b) => s + Math.max(0, b), 0),
  };
}

export interface MemberDescriptor {
  id: string;
  name: string;
  province: Province;
  /**
   * This person's age today. When any member has one, the projection works
   * per person: each gets their own CPP and OAS at their own ages, their own
   * OAS clawback, income that follows their own age and retirement age, and
   * pension income splitting between the two adults from 65.
   * Members under 18 get no CPP, OAS or splitting.
   */
  currentAge?: number;
  /** Age this person stops working. Defaults to the input's retirementAge. */
  retirementAge?: number;
  /** Their own estimate of monthly CPP at 65, today's dollars (My Service Canada). */
  cppMonthlyAt65?: number;
  /** Age this person starts CPP. Defaults to the input's cppStartAge. */
  cppStartAge?: number;
  /** Age this person starts OAS. Defaults to the input's oasStartAge. */
  oasStartAge?: number;
  /** Years this person will have lived in Canada after 18. Defaults to the input's. */
  oasResidencyYears?: number;
}

export interface MemberIncomeSourceEntry extends IncomeSourceEntry {
  memberId: string;
}

export interface MemberTypeShareTimelineEntry {
  effectiveYear: number;
  memberId: string;
  memberName?: string;
  province?: Province;
  rrspShare: number;
  tfsaShare: number;
  nonRegShare: number;
  cashShare: number;
}

/**
 * A portfolio glide-path step. At the given age the nominal return rate
 * shifts to `returnRate`. Steps are applied in ascending age order; the
 * most-recent step at or before the current simulation age is used.
 */
export interface GlidePathStep {
  age: number;
  returnRate: number;
}

/**
 * An expense-phase multiplier. From `fromAge` onward, all expenses are
 * multiplied by `factor` (on top of inflation). Supports step-down at
 * retirement, step-up for late-life healthcare, etc.
 */
export interface SpendingPhase {
  fromAge: number;
  /** Multiplier applied to inflation-adjusted expenses (e.g. 0.85 = -15%). */
  factor: number;
}

/**
 * A change of province of residence. From `fromAge` onward, income tax is
 * calculated using `province` instead of the input's starting province.
 */
export interface ProvinceChange {
  fromAge: number;
  province: Province;
}

/**
 * What if one person dies early? From the year after `lastAge` the household is one adult:
 *
 * - the late person's pay, CPP and OAS stop, and the survivor gets the CPP survivor's pension;
 * - `pensionShare` of the late person's pensions carries on to the survivor, and all of their
 *   other income (rent, for example);
 * - registered and other accounts pass to the survivor untaxed, as a spouse's rollover does;
 * - the survivor is taxed alone, with no pension splitting;
 * - yearly RRSP, TFSA and non-registered contributions stop;
 * - spending is multiplied by `spendingFactor`, and `lifeInsurance` is paid into cash.
 *
 * Works only when members carry their ages, and needs a second adult to survive.
 */
export interface SurvivorCase {
  memberId: string;
  /** The last age the person reaches. */
  lastAge: number;
  /** Household spending afterwards, as a share of before. Default 0.7. */
  spendingFactor?: number;
  /** Part of the late person's pensions the survivor keeps. Default 0.6. */
  pensionShare?: number;
  /** Tax-free lump sum paid the year after, today's dollars. Default 0. */
  lifeInsurance?: number;
}

/**
 * When a retired household spends less than its full amount (ADR 0022). Both rules cut what it lives
 * on, never its debt payments, and apply to `retirementIncome` as well as to its own spending.
 */
export interface SpendingRules {
  /**
   * Spend `cut` less in any year that opens with savings, less debts, under `below` of what they
   * were at retirement, after inflation.
   */
  badMarkets?: { cut: number; below: number };
  /** Spend `cut` less from the primary member's `fromAge` on. */
  later?: { cut: number; fromAge: number };
}

/** A home or other property, in this year's value. */
export interface PropertyEntry {
  name?: string;
  value: number;
  /** Yearly change in value, inflation included. Default 0. */
  annualAppreciation?: number;
  /** The primary member's age when it is sold. Never, if omitted. */
  sellAtAge?: number;
  /** Part of the price that becomes savings, after costs and any next home. Default 0.95. */
  netProceedsShare?: number;
  /** What it cost, for the taxable gain on a sale. Defaults to `value`. */
  costBasis?: number;
  /** A principal residence is sold tax-free. Default false. */
  primaryResidence?: boolean;
}

export interface CashFlowInput {
  /** Current age of primary member */
  currentAge: number;
  /** Target end age for projection */
  endAge: number;
  /** Province of residence */
  province: Province;
  /**
   * Flat annual employment income pre-retirement (legacy scalar).
   * Ignored when `incomeSources` is supplied.
   */
  employmentIncome: number;
  /** Age at which employment income stops */
  retirementAge: number;
  /**
   * Detailed income sources with per-source age ranges.
   * When provided this replaces the flat `employmentIncome` scalar.
   */
  incomeSources?: IncomeSourceEntry[];
  /** Member-level income sources for per-member reporting and taxation. */
  memberIncomeSources?: MemberIncomeSourceEntry[];
  /** Optional member list for per-member output. */
  members?: MemberDescriptor[];
  /** Historical per-member account-type attribution shares by effective year. */
  memberTypeShareTimeline?: MemberTypeShareTimelineEntry[];
  /** Annual living expenses (today's dollars) — used when expenseEntries is not provided. */
  annualExpenses: number;
  /**
   * Detailed expense entries with per-expense age ranges.
   * When provided the per-age sum replaces the flat `annualExpenses` scalar.
   */
  expenseEntries?: ExpenseEntry[];
  /** Inflation rate (decimal, e.g. 0.02) */
  inflationRate: number;
  /** Nominal return rate on investments (decimal) */
  nominalReturnRate: number;
  /** CPP start age */
  cppStartAge: number;
  /** CPP benefit fraction (0-1) */
  cppBenefitFraction?: number;
  /** OAS start age */
  oasStartAge: number;
  /** OAS residency years */
  oasResidencyYears?: number;
  /** Starting RRSP balance */
  rrspBalance: number;
  /** Starting TFSA balance */
  tfsaBalance: number;
  /** Starting non-registered balance */
  nonRegBalance: number;
  /** Annual RRSP contribution (pre-retirement), today's dollars; it grows with inflation. */
  rrspContribution?: number;
  /** Annual TFSA contribution (pre-retirement), today's dollars; it grows with inflation. */
  tfsaContribution?: number;
  /**
   * Unused TFSA room at the start, and how many people get a new yearly limit each January.
   * Contributions stop at the room; the rest is invested in the non-registered account instead,
   * like `nonRegContribution`. Money withdrawn adds room back the next year.
   * Left out, contributions are not limited.
   */
  tfsaRoom?: { unused: number; people: number };
  /**
   * Amount invested in the non-registered account each year before retirement,
   * today's dollars; it grows with inflation. It comes out of what is left after
   * tax, spending and the other contributions, so it is never more than that.
   */
  nonRegContribution?: number;
  /**
   * Age at which RRSP converts to RRIF with mandatory minimum withdrawals.
   * CRA requires conversion by end of the year the owner turns 71. Before 71
   * the minimum is 1 / (90 - age) of the balance at the start of the year.
   * Default: 71.
   */
  rrifConversionAge?: number;
  /**
   * Annual effective tax rate applied to non-registered account growth.
   * Models ongoing income tax on interest, dividends, and realised gains.
   * E.g. 0.25 means 25 % of each year's non-reg growth is paid as tax out of
   * the account. It is not added to taxable income as well, so it is charged
   * once. Default: 0 (no drag — backwards compatible).
   */
  nonRegTaxDragRate?: number;
  /**
   * Interest, dividends and other income the non-registered account pays out
   * each year, as a share of its balance (0.02 is 2%). It is part of the
   * account's return, is reinvested at cost, and is taxed every year at full
   * rates: right for interest and foreign dividends, a little high for eligible
   * Canadian ones. Use this or `nonRegTaxDragRate`, not both. Default: 0.
   */
  nonRegIncomeYield?: number;
  /**
   * Portfolio return-rate glide path. Each step overrides `nominalReturnRate`
   * starting from the given age. Falls back to `nominalReturnRate` when no
   * step applies.
   */
  glidePathSteps?: GlidePathStep[];
  /**
   * Per-phase expense multipliers applied on top of inflation-adjustment.
   * E.g. [{fromAge: 65, factor: 0.85}] reduces spending 15 % at retirement.
   */
  spendingPhases?: SpendingPhase[];
  /**
   * Planned moves between provinces. The most recent change at or before the
   * current age sets the province used for tax. Before the first change,
   * `province` applies.
   */
  provinceChanges?: ProvinceChange[];
  /**
   * Optional per-year return sequence. When provided, index i is used for year i
   * instead of nominalReturnRate / glide path (enables historical bootstrap).
   * An account with its own return rate moves by the same amount above or
   * below its rate as the year's return is above or below the plan's.
   */
  yearlyReturnRates?: number[];
  // ─── Cash / savings bucket ───────────────────────────────────────────────
  /**
   * Starting balance of cash / savings accounts (chequing, HISA, etc.).
   * These accounts are NOT invested at the portfolio return rate — they earn
   * the much lower `cashSavingsRate` instead. Default: 0.
   */
  cashBalance?: number;
  /**
   * Annual growth rate applied to the cash/savings bucket.
   * Models HISA or chequing interest. Default: 0.025 (2.5%).
   */
  cashSavingsRate?: number;
  /**
   * When true, any income surplus after expenses is automatically reinvested
   * into the non-registered investment account.
   * When false (default), surplus stays in the cash/savings bucket — the
   * conservative assumption that money not explicitly scheduled for investment
   * is not invested. `nonRegContribution` is invested either way.
   */
  investSurplus?: boolean;
  // ─── Per-account return rate overrides ───────────────────────────────────
  /**
   * Optional annual return rate for the RRSP account specifically.
   * Falls back to `nominalReturnRate` / glide-path when omitted.
   */
  rrspReturnRate?: number;
  /** Optional annual return rate for the TFSA account. */
  tfsaReturnRate?: number;
  /** Optional annual return rate for the non-registered account. */
  nonRegReturnRate?: number;
  /**
   * Withdrawal strategy to apply. Default: 'oas-optimized' (existing behaviour).
   * 'rrsp-first' aggressively draws RRSP before 71. 'tfsa-last' preserves TFSA for estate.
   * 'non-reg-first' draws non-reg ahead of shelter. 'proportional' draws pro-rata.
   * 'rrsp-then-tfsa' draws RRSPs until CPP or OAS starts and TFSAs after. 'custom' uses withdrawalOrder.
   */
  withdrawalStrategy?: WithdrawalStrategyId;
  /** Only used when withdrawalStrategy = 'custom'. Priority list of account buckets. */
  withdrawalOrder?: AccountBucket[];
  /**
   * What the household has to spend after tax in every retirement year, in today's dollars, in
   * place of its own spending. Debt payments come out of it, so the total stays level when a debt
   * is paid off. A survivor needs their share of it.
   */
  retirementIncome?: number;
  /**
   * Adjusted cost basis of the non-registered account at the start of the projection.
   * When omitted, cost basis is assumed equal to the opening balance (no embedded gain).
   */
  nonRegInitialAcb?: number;
  /**
   * Enable flexible spending guardrails (Guyton-Klinger style).
   * Annual expenses are clamped within [floor, ceiling] × previous-year real expenses.
   */
  flexSpendingEnabled?: boolean;
  /** Spending floor fraction (e.g. 0.90). Default 0.90. */
  flexSpendingFloor?: number;
  /** Spending ceiling fraction (e.g. 1.10). Default 1.10. */
  flexSpendingCeiling?: number;
  /** How spending in retirement gives way, to low savings and to age (ADR 0022). Default: it doesn't. */
  spendingRules?: SpendingRules;
  /**
   * Debts: mortgages, loans, lines of credit. Payments are paid out of each
   * year's cash flow, deductible interest lowers tax, and what is still owed
   * comes off `totalNetWorth`. Default: none.
   */
  liabilities?: LiabilityEntry[];
  /** Projects the household with one spouse dying early. Default: both reach the end. */
  survivorCase?: SurvivorCase;
  /**
   * Property the household owns. Its value is reported as `propertyValue` and stays out of
   * `totalNetWorth`, which is what can pay for spending; a sale moves its proceeds into the
   * non-registered account.
   */
  properties?: PropertyEntry[];
}

/** Income types that stop at retirement when they have no end age. */
const WORK_INCOME_TYPES = new Set(['EMPLOYMENT', 'SELF_EMPLOYMENT']);

/** One person's pay and self-employment income in a year. */
interface WorkEarnings {
  employment: number;
  selfEmployment: number;
}

/** CPP stops at 70, or from 65 once a person draws it (they can elect to stop). */
function paysCpp(age: number, cppStartAge: number): boolean {
  return age < 65 || (age < 70 && age < cppStartAge);
}

/** Where each member stands in a given projection year (per-person mode). */
interface MemberYear {
  age: number;
  retirementAge: number;
  /** This person's age in the projection's last year. */
  endAge: number;
  /** 18 or older at the start of the projection, and living. */
  adult: boolean;
}

/** The late member and who survives them, for the years after a death. */
interface Passing {
  memberId: string;
  survivorId: string;
  pensionShare: number;
}

/**
 * The age a person stops earning, from the work income the plan gives them, or null when the
 * plan shows no work ahead of them: their CPP estimate then stands as it is.
 */
function stopWorkAge(
  sources: readonly IncomeSourceEntry[],
  currentAge: number,
  retirementAge: number,
  projectionEndAge: number,
): number | null {
  const ends = sources
    .filter((src) => WORK_INCOME_TYPES.has(normalizeIncomeType(src.type)) && src.annualAmount > 0)
    .map((src) => incomeSourceEndAge(src, retirementAge, projectionEndAge) + 1);
  const stop = ends.length > 0 ? Math.max(...ends) : 0;
  return stop > currentAge ? stop : null;
}

/** Income types that count as eligible pension income at any age. */
const PENSION_INCOME_TYPES = new Set(['PENSION', 'DB_PENSION', 'DEFINED_BENEFIT_PENSION', 'ANNUITY']);
/** Income types that count as eligible pension income from 65. */
const RRIF_INCOME_TYPES = new Set(['RRSP/RRIF', 'RRIF', 'RRSP_RRIF']);

function normalizeIncomeType(type: string | undefined): string {
  return (type ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
}

/**
 * Each member's income for the year, using their own age and retirement age,
 * plus the part of it that counts as eligible pension income for splitting.
 */
function resolveMemberIncomeByOwnAge(
  members: MemberDescriptor[],
  memberIncomeSources: MemberIncomeSourceEntry[] | undefined,
  memberYears: Record<string, MemberYear>,
  inflationFactor: number,
  passing?: Passing | null,
): { income: Record<string, number>; eligiblePension: Record<string, number>; work: Record<string, WorkEarnings> } {
  const income = Object.fromEntries(members.map((m) => [m.id, 0])) as Record<string, number>;
  const eligiblePension = Object.fromEntries(members.map((m) => [m.id, 0])) as Record<string, number>;
  const work = Object.fromEntries(members.map((m) => [m.id, { employment: 0, selfEmployment: 0 }])) as Record<string, WorkEarnings>;
  for (const src of memberIncomeSources ?? []) {
    const my = memberYears[src.memberId];
    if (!my) continue;
    const start = src.startAge ?? 0;
    const end = incomeSourceEndAge(src, my.retirementAge, my.endAge);
    if (my.age < start || my.age > end) continue;
    const type = normalizeIncomeType(src.type);
    let amount = src.indexToInflation !== false ? src.annualAmount * inflationFactor : src.annualAmount;
    let receiver = src.memberId;
    if (passing && receiver === passing.memberId) {
      if (WORK_INCOME_TYPES.has(type) || type === '') continue;
      if (PENSION_INCOME_TYPES.has(type)) amount *= passing.pensionShare;
      receiver = passing.survivorId;
    }
    income[receiver] += amount;
    if (type === 'EMPLOYMENT') work[receiver].employment += amount;
    if (type === 'SELF_EMPLOYMENT') work[receiver].selfEmployment += amount;
    if (PENSION_INCOME_TYPES.has(type) || (RRIF_INCOME_TYPES.has(type) && memberYears[receiver].age >= 65)) {
      eligiblePension[receiver] += amount;
    }
  }
  return { income, eligiblePension, work };
}

/**
 * Eligible pension income from a list of income sources that are already
 * active this year: pension and annuity income at any age, RRIF income from
 * 65.
 */
function eligiblePensionFrom(
  sources: { type?: string; amount: number }[],
  age: number,
): number {
  let total = 0;
  for (const s of sources) {
    const type = normalizeIncomeType(s.type);
    if (PENSION_INCOME_TYPES.has(type) || (RRIF_INCOME_TYPES.has(type) && age >= 65)) total += s.amount;
  }
  return total;
}

/** Share of the most a member can move to a spouse by pension splitting. */
export const PENSION_SPLIT_MAX = 0.5;

export interface MemberTaxInput {
  id: string;
  province: Province;
  age: number;
  adult: boolean;
  /** Taxable income before OAS and before any pension splitting. */
  incomeBeforeOas: number;
  /** Eligible pension income this person could give to a spouse. */
  eligiblePension: number;
  /** OAS before clawback (0 if not started). */
  oasGross: number;
  oasStartAge: number;
  oasResidencyYears?: number;
  /** Base CPP and EI paid this year, for the credit. */
  payrollCreditAmount?: number;
  /** Canada employment amount this person can claim. */
  employmentAmount?: number;
}

export interface MemberTaxResult {
  id: string;
  /** Taxable income after splitting, including OAS. */
  taxable: number;
  oas: number;
  oasClawback: number;
  tax: number;
  federalTax: number;
  /** Positive: income received from the spouse. Negative: income given. */
  pensionSplit: number;
}

/** One person's tax and OAS after `moved` of pension income came from (or went to) their spouse. */
function taxMember(p: MemberTaxInput, moved: number, taxIndex: number, year?: number): MemberTaxResult {
  const income = p.incomeBeforeOas + moved;
  const oas = p.oasGross > 0
    ? calculateOasBenefit({
        startAge: p.oasStartAge,
        yearsOfResidency: p.oasResidencyYears,
        netIncome: income + p.oasGross,
        age: p.age,
        indexFactor: taxIndex,
        year,
      })
    : 0;
  const taxable = Math.max(0, income + oas);
  const t = calculateTaxOwed(taxable, p.province, taxIndex, {
    age: p.age,
    eligiblePensionIncome: Math.max(0, p.eligiblePension + moved),
    payrollCreditAmount: p.payrollCreditAmount,
    employmentAmount: p.employmentAmount,
  }, year);
  return {
    id: p.id,
    taxable,
    oas,
    oasClawback: Math.max(0, p.oasGross - oas),
    tax: t.totalTax,
    federalTax: t.federalTax,
    pensionSplit: moved,
  };
}

/**
 * Tax each person on their own income, with their own OAS clawback, and
 * split eligible pension income between the two oldest adults when that
 * lowers the household's tax plus clawback. Splitting moves up to half of
 * one spouse's eligible pension income to the other, as the T1032 election
 * allows: registered pension income at any age, RRIF and RRSP annuity
 * income from 65.
 *
 * `taxIndex` indexes the tax brackets and credits, OAS and its clawback
 * threshold, starting from the figures of `year` (see calculateTotalTax).
 */
export function taxMembersWithPensionSplitting(
  people: MemberTaxInput[],
  taxIndex: number,
  year?: number,
): MemberTaxResult[] {
  const adults = people.filter((p) => p.adult).sort((a, b) => b.age - a.age).slice(0, 2);
  const unsplit = people.map((p) => taxMember(p, 0, taxIndex, year));
  if (adults.length < 2) return unsplit;
  const [a, b] = adults;
  if (a.eligiblePension <= 0 && b.eligiblePension <= 0) return unsplit;

  // What a split is judged by: the household's tax, less the OAS it keeps. Only the two spouses'
  // tax changes with the split.
  const costWith = (forA: MemberTaxResult, forB: MemberTaxResult) => {
    let cost = 0;
    for (let i = 0; i < people.length; i++) {
      const r = people[i] === a ? forA : people[i] === b ? forB : unsplit[i];
      cost += r.tax - r.oas;
    }
    return cost;
  };
  let bestA = unsplit[people.indexOf(a)];
  let bestB = unsplit[people.indexOf(b)];
  let bestCost = costWith(bestA, bestB);
  let bestFraction = 0;
  // fraction > 0 moves from a to b; < 0 moves from b to a.
  const tryFraction = (f: number) => {
    if (f > PENSION_SPLIT_MAX || f < -PENSION_SPLIT_MAX) return;
    const amount = f >= 0 ? f * a.eligiblePension : -f * b.eligiblePension;
    if (amount <= 0) return;
    const toA = f >= 0 ? -amount : amount;
    const forA = taxMember(a, toA, taxIndex, year);
    const forB = taxMember(b, -toA, taxIndex, year);
    const cost = costWith(forA, forB);
    if (cost < bestCost - 0.5) {
      bestA = forA;
      bestB = forB;
      bestCost = cost;
      bestFraction = f;
    }
  };
  // Coarse pass in 10% steps, then 2.5% steps around the best.
  for (let i = -5; i <= 5; i++) if (i !== 0) tryFraction(i / 10);
  const centre = bestFraction;
  for (const d of [-0.075, -0.05, -0.025, 0.025, 0.05, 0.075]) tryFraction(Math.round((centre + d) * 1000) / 1000);
  return people.map((p, i) => (p === a ? bestA : p === b ? bestB : unsplit[i]));
}

/**
 * Last age (inclusive) at which an income source pays. An explicit endAge
 * always wins. Otherwise work income, and a source with no type, stops the
 * year before retirement; any other income lasts to the end of the projection.
 */
export function incomeSourceEndAge(
  src: Pick<IncomeSourceEntry, 'endAge' | 'type'>,
  retirementAge: number,
  projectionEndAge: number,
): number {
  if (src.endAge != null) return src.endAge;
  if (src.type == null || src.type === '') return retirementAge - 1;
  const normalized = src.type.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return WORK_INCOME_TYPES.has(normalized) ? retirementAge - 1 : projectionEndAge;
}

/**
 * Settling a year's withdrawals against the tax they cause converges quickly
 * (each pass adds the previous pass's tax gap); stop when the gap is under
 * half a dollar or after this many passes.
 */
// ─── One year's taxable income ───────────────────────────────────────────────
// Every income item of a year is recorded once, with the household amount and
// each member's part. Household taxable income, each member's taxable income and
// the OAS clawback income are all read from the same lines, so a new item (or a
// fix to one) can't reach some of those figures and miss the others.

export type IncomeLineKind =
  | 'other'              // employment and other non-government income
  | 'cpp'
  | 'oas'
  | 'rrspWithdrawal'     // RRSP/RRIF draws, including the RRIF minimum
  | 'rrspDeduction'      // RRSP contributions while working (negative)
  | 'payrollDeduction'   // enhanced CPP and CPP2 paid at work (negative)
  | 'capitalGain'        // taxable part of non-registered and property gains (inclusion applied)
  | 'investmentIncome'   // interest and dividends paid out by the non-registered account
  | 'deductibleInterest'; // interest on money borrowed to invest (negative)

export interface IncomeLine {
  kind: IncomeLineKind;
  household: number;
  byMember: Record<string, number>;
}

/** A household amount split between members by share (missing members get nothing). */
export function sharedLine(kind: IncomeLineKind, amount: number, shares: Record<string, number>): IncomeLine {
  const byMember: Record<string, number> = {};
  // A plain loop: a simulation splits amounts millions of times.
  for (const id in shares) byMember[id] = amount * (shares[id] ?? 0);
  return { kind, household: amount, byMember };
}

/** A line whose members' parts are known directly. */
export function memberLine(kind: IncomeLineKind, household: number, byMember: Record<string, number>): IncomeLine {
  return { kind, household, byMember };
}

/** Taxable income of the household, from every line except the kinds left out. */
export function householdTaxableIncome(lines: readonly IncomeLine[], leaveOut: readonly IncomeLineKind[] = []): number {
  return Math.max(0, lines.reduce((sum, l) => (leaveOut.includes(l.kind) ? sum : sum + l.household), 0));
}

/** One member's income from every line except the kinds left out; may be negative. */
export function memberIncome(
  lines: readonly IncomeLine[],
  memberId: string,
  leaveOut: readonly IncomeLineKind[] = [],
): number {
  return lines.reduce((sum, l) => (leaveOut.includes(l.kind) ? sum : sum + (l.byMember[memberId] ?? 0)), 0);
}

/** One member's taxable income, from every line except the kinds left out. */
export function memberTaxableIncome(
  lines: readonly IncomeLine[],
  memberId: string,
  leaveOut: readonly IncomeLineKind[] = [],
): number {
  return Math.max(0, memberIncome(lines, memberId, leaveOut));
}

function negated(values: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(values).map(([id, v]) => [id, -v]));
}

const DEFAULT_SURVIVOR_SPENDING = 0.7;
const DEFAULT_SURVIVOR_PENSION_SHARE = 0.6;
const MAX_SETTLE_PASSES = 25;
const SETTLE_TOLERANCE = 0.5;

/**
 * RRIF minimum withdrawal rate for the given age: CRA's schedule from 71, and
 * 1 / (90 - age) before that for someone who converts early.
 */
export function getRRIFMinRate(age: number): number {
  if (age < 71) return 1 / (90 - age);
  // CRA table caps at 95+ at 20 %
  const cappedAge = Math.min(age, 95);
  return RRIF_MINIMUM_WITHDRAWAL[cappedAge] ?? 0.2;
}

/**
 * Resolve the return rate for a given age from the glide path, falling back
 * to the base nominal return rate if no step applies.
 */
export function resolveReturnRate(
  age: number,
  nominalReturnRate: number,
  glidePathSteps?: GlidePathStep[],
): number {
  if (!glidePathSteps || glidePathSteps.length === 0) return nominalReturnRate;
  // Walk steps in descending age to find the most-recent applicable one
  const sorted = [...glidePathSteps].sort((a, b) => b.age - a.age);
  const match = sorted.find((s) => s.age <= age);
  return match ? match.returnRate : nominalReturnRate;
}

/**
 * Resolve the spending multiplier for a given age from the spending phases.
 * Returns 1.0 if no phase applies.
 */
function resolveSpendingFactor(age: number, spendingPhases?: SpendingPhase[]): number {
  if (!spendingPhases || spendingPhases.length === 0) return 1;
  const sorted = [...spendingPhases].sort((a, b) => b.fromAge - a.fromAge);
  const match = sorted.find((s) => s.fromAge <= age);
  return match ? match.factor : 1;
}

function resolveMemberTypeShares(
  members: MemberDescriptor[],
  timeline: MemberTypeShareTimelineEntry[] | undefined,
  year: number,
  key: 'rrspShare' | 'tfsaShare' | 'nonRegShare' | 'cashShare',
): Record<string, number> {
  const ids = members.map((m) => m.id);
  if (!ids.length) return {};

  // With no recorded ownership, split evenly among the adults when members
  // carry their ages (children don't own the household's accounts).
  const adultIds = members
    .filter((m) => m.currentAge != null && m.currentAge >= 18)
    .map((m) => m.id);
  const owners = members.some((m) => m.currentAge != null) && adultIds.length > 0 ? adultIds : ids;
  const evenSplit = () =>
    Object.fromEntries(ids.map((id) => [id, owners.includes(id) ? 1 / owners.length : 0]));
  if (!timeline || timeline.length === 0) {
    return evenSplit();
  }

  const byMember: Record<string, MemberTypeShareTimelineEntry | undefined> = {};
  for (const id of ids) {
    byMember[id] = timeline
      .filter((t) => t.memberId === id && t.effectiveYear <= year)
      .sort((a, b) => b.effectiveYear - a.effectiveYear)[0];
  }

  const raw: Record<string, number> = Object.fromEntries(
    ids.map((id) => [id, Math.max(0, byMember[id]?.[key] ?? 0)]),
  );
  const total = Object.values(raw).reduce((s, v) => s + v, 0);
  if (total <= 0) {
    return evenSplit();
  }
  for (const id of ids) raw[id] = raw[id] / total;
  return raw;
}

function resolveMemberOtherIncome(
  members: MemberDescriptor[],
  memberIncomeSources: MemberIncomeSourceEntry[] | undefined,
  age: number,
  inflationFactor: number,
  retirementAge: number,
  projectionEndAge: number,
): Record<string, number> {
  const base = Object.fromEntries(members.map((m) => [m.id, 0])) as Record<string, number>;
  if (!memberIncomeSources || memberIncomeSources.length === 0) return base;

  for (const src of memberIncomeSources) {
    const start = src.startAge ?? 0;
    const end = incomeSourceEndAge(src, retirementAge, projectionEndAge);
    if (age < start || age > end) continue;
    const amount = src.indexToInflation !== false
      ? src.annualAmount * inflationFactor
      : src.annualAmount;
    if (base[src.memberId] == null) base[src.memberId] = 0;
    base[src.memberId] += amount;
  }

  return base;
}

/**
 * Resolve the province of residence for a given age from the province changes.
 * Returns the starting province if no change applies.
 */
function resolveProvince(age: number, province: Province, provinceChanges?: ProvinceChange[]): Province {
  if (!provinceChanges || provinceChanges.length === 0) return province;
  const sorted = [...provinceChanges].sort((a, b) => b.fromAge - a.fromAge);
  const match = sorted.find((c) => c.fromAge <= age);
  return match ? match.province : province;
}

// ---------------------------------------------------------------------------
// Withdrawal strategy dispatch helpers
// ---------------------------------------------------------------------------

interface WithdrawalInputs {
  shortfall: number;
  cash: number; rrsp: number; tfsa: number; nonReg: number;
  forcedRrspWithdrawal: number;
  rrspHeadroom: number;
  isWorking: boolean;
  /** Whether anyone is paid CPP or OAS this year. */
  benefitsStarted: boolean;
  strategy: WithdrawalStrategyId;
  customOrder?: AccountBucket[];
}

interface WithdrawalAmounts {
  cashW: number; rrspW: number; tfsaW: number; nonRegW: number;
}

function applyWithdrawalStrategy(inputs: WithdrawalInputs): WithdrawalAmounts {
  const { shortfall, cash, rrsp, tfsa, nonReg, forcedRrspWithdrawal, rrspHeadroom, isWorking, benefitsStarted, strategy, customOrder } = inputs;
  const availRrsp = Math.max(0, rrsp - forcedRrspWithdrawal);
  // A gap while working is paid from savings too, leaving the RRSP for last: it is taxed at a
  // working year's rate and its room is lost.
  if (isWorking) {
    return _customOrder(shortfall, cash, availRrsp, tfsa, nonReg, forcedRrspWithdrawal, ['CASH', 'NON_REG', 'TFSA', 'RRSP']);
  }
  switch (strategy) {
    case 'oas-optimized': return _oasOptimized(shortfall, cash, availRrsp, tfsa, nonReg, rrspHeadroom, forcedRrspWithdrawal);
    case 'rrsp-first':    return _rrspFirst(shortfall, cash, availRrsp, tfsa, nonReg, forcedRrspWithdrawal);
    case 'tfsa-last':     return _tfsaLast(shortfall, cash, availRrsp, tfsa, nonReg, rrspHeadroom, forcedRrspWithdrawal);
    case 'non-reg-first': return _nonRegFirst(shortfall, cash, availRrsp, tfsa, nonReg, rrspHeadroom, forcedRrspWithdrawal);
    case 'proportional':  return _proportional(shortfall, cash, availRrsp, tfsa, nonReg, forcedRrspWithdrawal);
    case 'rrsp-then-tfsa': return _customOrder(shortfall, cash, availRrsp, tfsa, nonReg, forcedRrspWithdrawal, benefitsStarted ? WITH_BENEFITS : BEFORE_BENEFITS);
    case 'custom':        return _customOrder(shortfall, cash, availRrsp, tfsa, nonReg, forcedRrspWithdrawal, customOrder ?? ['CASH', 'RRSP', 'TFSA', 'NON_REG']);
    default:              return _oasOptimized(shortfall, cash, availRrsp, tfsa, nonReg, rrspHeadroom, forcedRrspWithdrawal);
  }
}

/**
 * RRSP until benefits, then TFSA (ADR 0020). RRSP money comes out while no income-tested benefit is
 * being paid; TFSA money, which counts as no one's income, once one is. The non-registered account
 * is last: when money was borrowed to invest in it, a sale spent on living costs that much of the
 * loan's interest deduction.
 */
const BEFORE_BENEFITS: AccountBucket[] = ['CASH', 'RRSP', 'TFSA', 'NON_REG'];
const WITH_BENEFITS: AccountBucket[] = ['CASH', 'TFSA', 'RRSP', 'NON_REG'];

/** OAS-optimized (default): Cash → RRSP≤threshold → TFSA → Non-Reg → RRSP>threshold */
function _oasOptimized(sh: number, cash: number, availRrsp: number, tfsa: number, nonReg: number, headroom: number, forced: number): WithdrawalAmounts {
  const cashW      = Math.min(sh, cash);
  const rem1       = sh - cashW;
  const rrspBelowW = Math.min(rem1, availRrsp, headroom);
  const rem2       = rem1 - rrspBelowW;
  const tfsaW      = Math.min(rem2, tfsa);
  const rem3       = rem2 - tfsaW;
  const nonRegW    = Math.min(rem3, nonReg);
  const rem4       = rem3 - nonRegW;
  const rrspAboveW = Math.min(rem4, Math.max(0, availRrsp - rrspBelowW));
  return { cashW, rrspW: forced + rrspBelowW + rrspAboveW, tfsaW, nonRegW };
}

/** RRSP-first (meltdown): Cash → RRSP → Non-Reg → TFSA */
function _rrspFirst(sh: number, cash: number, availRrsp: number, tfsa: number, nonReg: number, forced: number): WithdrawalAmounts {
  const cashW   = Math.min(sh, cash);
  const rem1    = sh - cashW;
  const rrspW   = Math.min(rem1, availRrsp);
  const rem2    = rem1 - rrspW;
  const nonRegW = Math.min(rem2, nonReg);
  const rem3    = rem2 - nonRegW;
  const tfsaW   = Math.min(rem3, tfsa);
  return { cashW, rrspW: forced + rrspW, tfsaW, nonRegW };
}

/** TFSA-last (estate): Cash → RRSP≤threshold → Non-Reg → RRSP>threshold → TFSA */
function _tfsaLast(sh: number, cash: number, availRrsp: number, tfsa: number, nonReg: number, headroom: number, forced: number): WithdrawalAmounts {
  const cashW      = Math.min(sh, cash);
  const rem1       = sh - cashW;
  const rrspBelowW = Math.min(rem1, availRrsp, headroom);
  const rem2       = rem1 - rrspBelowW;
  const nonRegW    = Math.min(rem2, nonReg);
  const rem3       = rem2 - nonRegW;
  const rrspAboveW = Math.min(rem3, Math.max(0, availRrsp - rrspBelowW));
  const rem4       = rem3 - rrspAboveW;
  const tfsaW      = Math.min(rem4, tfsa);
  return { cashW, rrspW: forced + rrspBelowW + rrspAboveW, tfsaW, nonRegW };
}

/** Non-reg first (capital gains): Cash → Non-Reg → RRSP≤threshold → TFSA → RRSP>threshold */
function _nonRegFirst(sh: number, cash: number, availRrsp: number, tfsa: number, nonReg: number, headroom: number, forced: number): WithdrawalAmounts {
  const cashW      = Math.min(sh, cash);
  const rem1       = sh - cashW;
  const nonRegW    = Math.min(rem1, nonReg);
  const rem2       = rem1 - nonRegW;
  const rrspBelowW = Math.min(rem2, availRrsp, headroom);
  const rem3       = rem2 - rrspBelowW;
  const tfsaW      = Math.min(rem3, tfsa);
  const rem4       = rem3 - tfsaW;
  const rrspAboveW = Math.min(rem4, Math.max(0, availRrsp - rrspBelowW));
  return { cashW, rrspW: forced + rrspBelowW + rrspAboveW, tfsaW, nonRegW };
}

/** Proportional: draw pro-rata from all non-zero accounts. */
function _proportional(sh: number, cash: number, availRrsp: number, tfsa: number, nonReg: number, forced: number): WithdrawalAmounts {
  const total = cash + availRrsp + tfsa + nonReg;
  if (total <= 0) return { cashW: 0, rrspW: forced, tfsaW: 0, nonRegW: 0 };
  const scale = Math.min(sh, total) / total;
  return { cashW: round(cash * scale), rrspW: round(forced + availRrsp * scale), tfsaW: round(tfsa * scale), nonRegW: round(nonReg * scale) };
}

/** Custom order: user-defined priority array, cascades until shortfall met. */
function _customOrder(sh: number, cash: number, availRrsp: number, tfsa: number, nonReg: number, forced: number, order: AccountBucket[]): WithdrawalAmounts {
  let rem = sh;
  let cashW = 0, rrspW = forced, tfsaW = 0, nonRegW = 0;
  const avail: Record<AccountBucket, number> = { CASH: cash, RRSP: availRrsp, TFSA: tfsa, NON_REG: nonReg };
  for (const bucket of order) {
    if (rem <= 0) break;
    const take = Math.min(rem, avail[bucket]);
    avail[bucket] -= take;
    rem -= take;
    if (bucket === 'CASH')    cashW   += take;
    if (bucket === 'RRSP')    rrspW   += take;
    if (bucket === 'TFSA')    tfsaW   += take;
    if (bucket === 'NON_REG') nonRegW += take;
  }
  return { cashW, rrspW, tfsaW, nonRegW };
}

/** The non-registered savings with no loan behind them: the plan's total less the accounts that loans bought. */
export function unborrowedNonReg(
  input: Pick<CashFlowInput, 'nonRegBalance' | 'nonRegInitialAcb' | 'liabilities'>,
): { balance: number; cost: number } {
  let balance = input.nonRegBalance;
  let boughtCost = 0;
  for (const { investment } of input.liabilities ?? []) {
    if (!investment) continue;
    balance -= investment.value;
    boughtCost += investment.costBasis ?? investment.value;
  }
  balance = Math.max(0, balance);
  // With no cost recorded, assume no gain.
  return { balance, cost: input.nonRegInitialAcb != null ? Math.max(0, input.nonRegInitialAcb - boughtCost) : balance };
}

/** Runs a prepared projection, optionally with another return for each year. */
export type PreparedProjection = (yearlyReturnRates?: number[]) => ProjectionYear[];

/**
 * Run a deterministic year-by-year cash-flow projection.
 * This is the core projection engine — Monte Carlo runs the same projection
 * with randomised return sequences.
 */
export function runCashFlowProjection(input: CashFlowInput): ProjectionYear[] {
  return prepareProjection(input)();
}

/**
 * Work out everything in the plan that market returns can't change, once, and get back a function
 * that runs the plan's balances through a sequence of returns. A simulation calls it for every
 * trial. Leave the input unchanged while using it.
 */
export function prepareProjection(input: CashFlowInput): PreparedProjection {
  const currentYear = new Date().getFullYear();
  const members = input.members ?? [];
  // Tax brackets, credits, maximum CPP, OAS and the clawback threshold are
  // indexed to inflation each year. The latest published figures can be for an earlier year, so first
  // carry them forward to this year, then index them with the plan's inflation like every other amount.
  // CPP benefit amounts are published after the rest, so they can be a year behind.
  const figures = governmentFigures(currentYear);
  const catchUpFrom = (year: number) => Math.pow(1 + input.inflationRate, Math.max(0, currentYear - year));
  const taxTableCatchUp = catchUpFrom(figures.year);
  const cppCatchUp = catchUpFrom(figures.cpp.benefitAmountsYear);

  const rrifConversionAge = input.rrifConversionAge ?? 71;
  const nonRegTaxDragRate = input.nonRegTaxDragRate ?? 0;
  const cashSavingsRate   = input.cashSavingsRate ?? 0.025;
  const investSurplus     = input.investSurplus ?? false;
  const strategy          = input.withdrawalStrategy ?? 'oas-optimized';

  // Flex spending guardrail settings
  const flexEnabled  = input.flexSpendingEnabled ?? false;
  const flexFloor    = input.flexSpendingFloor    ?? 0.90;
  const flexCeiling  = input.flexSpendingCeiling  ?? 1.10;

  // Flex spending: track previous year's real expense level for clamping
  let prevBaseExpenses: number | null = null;

  // Debts. One with an account behind it depends on the markets, so it is stepped in each run.
  const debts = (input.liabilities ?? []).filter((d) => d && Number.isFinite(d.balance));
  const liabilities = debts.filter((d) => !d.investment);
  const loans = debts.filter((d): d is LiabilityEntry & InvestmentLoanTerms => d.investment != null);
  const liabilityBalances = liabilities.map((d) => Math.max(0, d.balance));
  const memberIdList = members.map((m) => m.id);

  // Per-person mode: members carry their own ages, CPP and OAS.
  const perMember = members.some((m) => m.currentAge != null);
  const projectionYears = input.endAge - input.currentAge;
  const memberStartAge = (m: MemberDescriptor) => m.currentAge ?? input.currentAge;
  const adultCount = perMember ? members.filter((m) => memberStartAge(m) >= 18).length : 0;
  // A household debt with no named member is the adults' (children claim no interest).
  const debtSharers = perMember && adultCount > 0
    ? members.filter((m) => memberStartAge(m) >= 18).map((m) => m.id)
    : memberIdList;

  // The household after one spouse's early death, if the input asks for it.
  const survivorCase = perMember ? input.survivorCase : undefined;
  const late = members.find((m) => m.id === survivorCase?.memberId && memberStartAge(m) >= 18);
  const survivor = late
    ? members.filter((m) => m.id !== late.id && memberStartAge(m) >= 18)
        .sort((a, b) => memberStartAge(b) - memberStartAge(a))[0]
    : undefined;
  const lastYearTogether = survivorCase && late && survivor
    ? Math.max(0, survivorCase.lastAge - memberStartAge(late))
    : Infinity;
  const passing: Passing | null = late && survivor
    ? { memberId: late.id, survivorId: survivor.id, pensionShare: survivorCase?.pensionShare ?? DEFAULT_SURVIVOR_PENSION_SHARE }
    : null;

  // How much of each CPP estimate is kept by stopping work before 65. A fraction the plan gives
  // is taken as final; it already says how much was earned.
  const cppKept = (sources: readonly IncomeSourceEntry[], startAge: number, retirementAge: number, averagedUntil: number) => {
    const stop = stopWorkAge(sources, startAge, retirementAge, startAge + projectionYears);
    return stop == null ? 1 : cppWorkFactor(stop, averagedUntil);
  };
  const memberSources = (id: string) => (input.memberIncomeSources ?? []).filter((src) => src.memberId === id);
  const memberCppKept: Record<string, number> = Object.fromEntries(perMember
    ? members.map((m) => [m.id, input.cppBenefitFraction != null && m.cppMonthlyAt65 == null ? 1 : cppKept(
        memberSources(m.id), memberStartAge(m), m.retirementAge ?? input.retirementAge,
        Math.max(CPP_RULES.earliestStartAge, m.cppStartAge ?? input.cppStartAge),
      )])
    : []);
  const householdCppKept = perMember || input.cppBenefitFraction != null ? 1 : cppKept(
    input.incomeSources?.length ? input.incomeSources : [{ type: 'EMPLOYMENT', annualAmount: input.employmentIncome }],
    input.currentAge, input.retirementAge, Math.max(CPP_RULES.earliestStartAge, input.cppStartAge),
  );
  // The late spouse's CPP at 65, today's dollars: what the survivor's pension is a share of.
  const lateCppAt65 = !late || !survivorCase ? 0 : calculateCppBenefit({
    startAge: 65,
    benefitFraction: input.cppBenefitFraction,
    monthlyAt65: late.cppMonthlyAt65,
    indexFactor: cppCatchUp,
    year: currentYear,
  }) * (input.cppBenefitFraction != null && late.cppMonthlyAt65 == null ? 1 : cppKept(
    memberSources(late.id), memberStartAge(late), late.retirementAge ?? input.retirementAge, survivorCase.lastAge + 1,
  ));

  // Everything about a year that markets can't change: contributions, income, benefits, spending,
  // debts and who owns what. Called once per year, in order (debts carry over).
  const planYear = (age: number) => {
    const yearIndex = age - input.currentAge;
    const alone = yearIndex > lastYearTogether ? passing : null;
    const sharesFor = (key: 'rrspShare' | 'tfsaShare' | 'nonRegShare' | 'cashShare') => {
      const shares = resolveMemberTypeShares(members, input.memberTypeShareTimeline, currentYear + yearIndex, key);
      if (!alone) return shares;
      return {
        ...shares,
        [alone.memberId]: 0,
        [alone.survivorId]: (shares[alone.survivorId] ?? 0) + (shares[alone.memberId] ?? 0),
      };
    };
    const year = currentYear + yearIndex;

    // ── The plan's own return rate ────────────────────────────────────────────
    const planReturnRate = resolveReturnRate(age, input.nominalReturnRate, input.glidePathSteps);
    const inflationFactor = Math.pow(1 + input.inflationRate, yearIndex);
    const taxIndex = inflationFactor * taxTableCatchUp;

    // ── Contributions (pre-retirement only) ───────────────────────────────────
    // Contributions are in today's dollars and rise with inflation, like income.
    // A widowed household works as long as the survivor does, and saves nothing new.
    const isWorking = alone && survivor
      ? memberStartAge(survivor) + yearIndex < (survivor.retirementAge ?? input.retirementAge)
      : age < input.retirementAge;
    const isSaving = isWorking && !alone;
    const rrspContribution = isSaving ? (input.rrspContribution ?? 0) * inflationFactor : 0;
    const tfsaAnnualLimit = resolveTfsaAnnualLimit(year, input.inflationRate);
    const plannedTfsa = isSaving ? (input.tfsaContribution ?? 0) * inflationFactor : 0;

    // ── Property ──────────────────────────────────────────────────────────────
    let propertyValue = 0;
    let propertySaleProceeds = 0;
    let propertyGain = 0;
    for (const property of input.properties ?? []) {
      const value = property.value * Math.pow(1 + (property.annualAppreciation ?? 0), yearIndex);
      if (property.sellAtAge == null || age < property.sellAtAge) {
        propertyValue += value;
      } else if (age === property.sellAtAge) {
        propertySaleProceeds += value * (property.netProceedsShare ?? 0.95);
        if (!property.primaryResidence) {
          propertyGain += Math.max(0, value - (property.costBasis ?? property.value)) * CAPITAL_GAINS_INCLUSION_RATE;
        }
      }
    }

    // ── Income ────────────────────────────────────────────────────────────────
    let employmentIncome: number;
    // Eligible pension income among the household's income sources, for the
    // pension income amount when the household is taxed as one person.
    let householdEligiblePension = 0;
    if (input.incomeSources && input.incomeSources.length > 0) {
      const active = input.incomeSources
        .filter((src) => {
          const start = src.startAge ?? 0;
          const end = incomeSourceEndAge(src, input.retirementAge, input.endAge);
          return age >= start && age <= end;
        })
        .map((src) => ({
          type: src.type,
          amount: src.indexToInflation !== false ? src.annualAmount * inflationFactor : src.annualAmount,
        }));
      employmentIncome = active.reduce((sum, src) => sum + src.amount, 0);
      householdEligiblePension = eligiblePensionFrom(active, age);
    } else {
      employmentIncome = isWorking ? input.employmentIncome * inflationFactor : 0;
    }

    // Per-person mode: each member's own age this year.
    const memberYears: Record<string, MemberYear> = perMember
      ? Object.fromEntries(members.map((m) => [m.id, {
          age: memberStartAge(m) + yearIndex,
          retirementAge: m.retirementAge ?? input.retirementAge,
          endAge: memberStartAge(m) + projectionYears,
          adult: memberStartAge(m) >= 18 && m.id !== alone?.memberId,
        }]))
      : {};

    let memberOtherIncome: Record<string, number>;
    let memberEligiblePension: Record<string, number> = {};
    // CPP and EI on each earner's pay. In per-person mode an earner is a member;
    // otherwise each work income is taken to be a different person's.
    let payrolls: { memberId?: string; result: PayrollResult }[] = [];
    if (perMember) {
      const r = resolveMemberIncomeByOwnAge(members, input.memberIncomeSources, memberYears, inflationFactor, alone);
      memberOtherIncome = r.income;
      memberEligiblePension = r.eligiblePension;
      payrolls = members.map((m) => ({
        memberId: m.id,
        result: calculatePayrollContributions({
          ...r.work[m.id],
          paysCpp: paysCpp(memberYears[m.id].age, m.cppStartAge ?? input.cppStartAge),
          indexFactor: taxIndex,
          year: currentYear,
        }),
      }));
      // Each person's income follows their own age and retirement age.
      if (input.memberIncomeSources && input.memberIncomeSources.length > 0) {
        employmentIncome = Object.values(memberOtherIncome).reduce((s, v) => s + v, 0);
      }
    } else {
      memberOtherIncome = resolveMemberOtherIncome(
        members,
        input.memberIncomeSources,
        age,
        inflationFactor,
        input.retirementAge,
        input.endAge,
      );
      for (const m of members) memberEligiblePension[m.id] = 0;
      for (const src of input.memberIncomeSources ?? []) {
        const start = src.startAge ?? 0;
        const end = incomeSourceEndAge(src, input.retirementAge, input.endAge);
        if (age < start || age > end || memberEligiblePension[src.memberId] == null) continue;
        const amount = src.indexToInflation !== false ? src.annualAmount * inflationFactor : src.annualAmount;
        memberEligiblePension[src.memberId] += eligiblePensionFrom([{ type: src.type, amount }], age);
      }
      const workSources: (IncomeSourceEntry & { memberId?: string })[] =
        members.length > 0 ? input.memberIncomeSources ?? [] : input.incomeSources ?? [];
      payrolls = workSources
        .filter((src) => age >= (src.startAge ?? 0) && age <= incomeSourceEndAge(src, input.retirementAge, input.endAge))
        .map((src) => {
          const type = normalizeIncomeType(src.type);
          const amount = src.indexToInflation !== false ? src.annualAmount * inflationFactor : src.annualAmount;
          return {
            memberId: src.memberId,
            result: calculatePayrollContributions({
              employment: type === 'EMPLOYMENT' ? amount : 0,
              selfEmployment: type === 'SELF_EMPLOYMENT' ? amount : 0,
              paysCpp: paysCpp(age, input.cppStartAge),
              indexFactor: taxIndex,
              year: currentYear,
            }),
          };
        });
    }
    const payrollSum = (field: keyof PayrollResult, memberId?: string) =>
      payrolls.reduce((sum, p) => (memberId == null || p.memberId === memberId ? sum + p.result[field] : sum), 0);
    const payrollContributions = payrollSum('total');
    /** The credits a person (or the household, taxed as one) gets for what they paid at work. */
    const payrollCreditsOf = (memberId?: string) => ({
      payrollCreditAmount: payrollSum('creditAmount', memberId),
      employmentAmount: payrollSum('employmentAmount', memberId),
    });
    const householdPayrollCredits = payrollCreditsOf();
    const memberPayrollCredits = Object.fromEntries(members.map((m) => [m.id, payrollCreditsOf(m.id)]));
    const payrollDeductionLine = memberLine('payrollDeduction', -payrollSum('deduction'), Object.fromEntries(
      members.map((m) => [m.id, -payrollSum('deduction', m.id)]),
    ));

    // ── CPP ───────────────────────────────────────────────────────────────────
    // Per person: each adult's own CPP from their own estimate (or the
    // household's benefit fraction) at their own start age.
    const memberCpp: Record<string, number> = {};
    const memberOasGross: Record<string, number> = {};
    let cppIncome: number;
    let oasBenefitGross: number;
    if (perMember) {
      cppIncome = 0;
      oasBenefitGross = 0;
      for (const m of members) {
        const my = memberYears[m.id];
        const cppStart = m.cppStartAge ?? input.cppStartAge;
        const oasStart = m.oasStartAge ?? input.oasStartAge;
        memberCpp[m.id] = my.adult && my.age >= cppStart
          ? calculateCppBenefit({
              startAge: cppStart,
              benefitFraction: input.cppBenefitFraction,
              monthlyAt65: m.cppMonthlyAt65,
              indexFactor: cppCatchUp,
              year: currentYear,
            }) * memberCppKept[m.id] * inflationFactor
          : 0;
        if (m.id === alone?.survivorId) {
          memberCpp[m.id] += calculateCppSurvivorPension({
            age: my.age,
            ownCpp: memberCpp[m.id],
            spouseCppAt65: lateCppAt65 * inflationFactor,
            indexFactor: inflationFactor * cppCatchUp,
            year: currentYear,
          });
        }
        memberOasGross[m.id] = my.adult && my.age >= oasStart
          ? calculateOasBenefit({
              startAge: oasStart,
              yearsOfResidency: m.oasResidencyYears ?? input.oasResidencyYears,
              age: my.age,
              indexFactor: taxIndex,
              year: currentYear,
            })
          : 0;
        cppIncome += memberCpp[m.id];
        oasBenefitGross += memberOasGross[m.id];
      }
    } else {
      cppIncome = age >= input.cppStartAge
        ? calculateCppBenefit({
            startAge: input.cppStartAge,
            benefitFraction: input.cppBenefitFraction,
            indexFactor: cppCatchUp,
            year: currentYear,
          }) * householdCppKept * inflationFactor
        : 0;

      // ── OAS (first pass — no clawback yet; clawback applied after total income known) ──
      oasBenefitGross = age >= input.oasStartAge
        ? calculateOasBenefit({
            startAge: input.oasStartAge,
            yearsOfResidency: input.oasResidencyYears,
            age,
            indexFactor: taxIndex,
            year: currentYear,
          })
        : 0;
    }

    // ── Expenses ──────────────────────────────────────────────────────────────
    const survivorFactor = alone ? survivorCase?.spendingFactor ?? DEFAULT_SURVIVOR_SPENDING : 1;
    const level = isWorking ? undefined : input.retirementIncome;
    const spendingFactor = level == null ? resolveSpendingFactor(age, input.spendingPhases) * survivorFactor : survivorFactor;
    const province = resolveProvince(age, input.province, input.provinceChanges);
    let baseExpenses: number;
    if (input.expenseEntries && input.expenseEntries.length > 0) {
      baseExpenses = input.expenseEntries
        .filter((exp) => {
          const start = exp.startAge ?? 0;
          const end   = exp.endAge   ?? input.endAge;
          return age >= start && age <= end;
        })
        .reduce((sum, exp) => {
          const amount =
            exp.indexToInflation !== false
              ? exp.annualAmount * inflationFactor
              : exp.annualAmount;
          return sum + amount;
        }, 0);
    } else {
      baseExpenses = input.annualExpenses * inflationFactor;
    }
    let expenses = baseExpenses * spendingFactor;

    // ── Flex spending guardrails (Guyton-Klinger style) ───────────────────────
    // Clamps expenses within [floor, ceiling] × last-year's real spend level.
    // Only applied in retirement when we have a meaningful prior-year base.
    if (flexEnabled && !isWorking && prevBaseExpenses !== null && yearIndex !== lastYearTogether + 1) {
      const floor   = prevBaseExpenses * (1 + input.inflationRate) * flexFloor;
      const ceiling = prevBaseExpenses * (1 + input.inflationRate) * flexCeiling;
      expenses = Math.max(floor, Math.min(ceiling, expenses));
    }
    prevBaseExpenses = baseExpenses * spendingFactor;

    // ── Debts ─────────────────────────────────────────────────────────────────
    // Payments are cash going out like any other spending; deductible interest
    // (money borrowed to invest) lowers taxable and net income.
    const debt = stepLiabilities(
      alone ? liabilities.map((d) => (d.memberId === alone.memberId ? { ...d, memberId: alone.survivorId } : d)) : liabilities,
      liabilityBalances, age, memberIdList,
      alone ? debtSharers.filter((id) => id !== alone.memberId) : debtSharers,
    );
    const laterCut = !isWorking && input.spendingRules?.later && age >= input.spendingRules.later.fromAge ? input.spendingRules.later.cut : 0;
    const spendingBeforeRules = level == null ? expenses : level * inflationFactor * survivorFactor - (debt.payments - debt.payoffs);
    const livingExpenses = Math.max(0, spendingBeforeRules) * (1 - laterCut);
    expenses = livingExpenses + debt.payments;
    const { payments: debtPayments, interest: debtInterest, balance: liabilityBalance } = debt;
    const loanClaims = loans.map((loan) => {
      const claimant = alone && loan.memberId === alone.memberId ? alone.survivorId : loan.memberId;
      const claimants = claimant && memberIdList.includes(claimant)
        ? [claimant]
        : debtSharers.filter((id) => id !== alone?.memberId);
      return Object.fromEntries(claimants.map((id) => [id, 1 / claimants.length]));
    });
    const deductibleInterestLine = memberLine('deductibleInterest', -debt.deductibleInterest, negated(debt.deductibleByMember));

    // ── Who owns what ─────────────────────────────────────────────────────────
    const memberShares = members.length > 0
      ? {
          rrsp: sharesFor('rrspShare'),
          tfsa: sharesFor('tfsaShare'),
          nonReg: sharesFor('nonRegShare'),
          cash: sharesFor('cashShare'),
        }
      : null;
    const rs: Record<string, number> = perMember && memberShares ? memberShares.rrsp : {};
    const nonRegShares: Record<string, number> = memberShares?.nonReg ?? {};
    const minimumRateAt = (atAge: number) => (atAge >= rrifConversionAge ? getRRIFMinRate(atAge) : 0);
    const rrifMinimumRate = perMember
      ? members.reduce((sum, m) => sum + (rs[m.id] ?? 0) * minimumRateAt(memberYears[m.id].age), 0)
      : minimumRateAt(age);

    return {
      age, year, alone, planReturnRate, inflationFactor, taxIndex, isWorking, isSaving, rrspContribution, plannedTfsa, tfsaAnnualLimit,
      propertyValue, propertySaleProceeds, propertyGain, employmentIncome, householdEligiblePension, memberYears, memberOtherIncome,
      memberEligiblePension, payrollContributions, memberPayrollCredits, householdPayrollCredits, payrollDeductionLine, cppIncome, memberCpp,
      oasBenefitGross, memberOasGross, spendingFactor, province, livingExpenses, expenses, debtPayments, debtInterest, liabilityBalance,
      deductibleInterestLine, memberShares, rs, nonRegShares, rrifMinimumRate, benefitsStarted: cppIncome + oasBenefitGross > 0,
      levelIncome: level != null, spendingBeforeRules, laterCut, loanClaims,
    };
  };
  const plannedYears = Array.from(
    { length: Math.max(0, Math.floor(input.endAge - input.currentAge) + 1) },
    (_, yearIndex) => planYear(input.currentAge + yearIndex),
  );

  return (yearlyReturnRates = input.yearlyReturnRates) => {
    const years: ProjectionYear[] = [];
    let rrsp   = input.rrspBalance;
    let tfsa   = input.tfsaBalance;
    let cash   = input.cashBalance ?? 0;

    // `nonReg` is the savings with no loan behind them; the accounts loans bought are in `loanStates`.
    const loanStates = loans.map((loan) => openInvestmentLoan(loan.balance, loan.investment));
    const { balance: openingNonReg, cost: openingCost } = unborrowedNonReg(input);
    let nonReg = openingNonReg;
    let nonRegAcb = openingCost;

    let tfsaRoom = input.tfsaRoom ? Math.max(0, input.tfsaRoom.unused) : Infinity;
    let tfsaRoomRestored = 0; // last year's withdrawals

    // Savings less debts, in today's dollars: at the start of retirement, and at the start of each year.
    const badMarkets = input.spendingRules?.badMarkets;
    let savingsAtRetirement: number | null = null;
    let openingSavings = input.rrspBalance + input.tfsaBalance + input.nonRegBalance + cash
      - debts.reduce((sum, d) => sum + Math.max(0, d.balance), 0);

    for (let yearIndex = 0; yearIndex < plannedYears.length; yearIndex++) {
      const {
        age, year, alone, planReturnRate, inflationFactor, taxIndex, isWorking, isSaving, rrspContribution, plannedTfsa, tfsaAnnualLimit,
        propertyValue, propertySaleProceeds, propertyGain, employmentIncome, householdEligiblePension, memberYears, memberOtherIncome,
        memberEligiblePension, payrollContributions, memberPayrollCredits, householdPayrollCredits, payrollDeductionLine, cppIncome, memberCpp,
        oasBenefitGross, memberOasGross, spendingFactor, province, memberShares, rs, nonRegShares, rrifMinimumRate, benefitsStarted,
        levelIncome, spendingBeforeRules, laterCut, loanClaims,
      } = plannedYears[yearIndex];
      let { livingExpenses, expenses, debtPayments, debtInterest, liabilityBalance, deductibleInterestLine } = plannedYears[yearIndex];

      // ── Return rate (the plan's, or this run's own sequence) ──────────────────
      const returnRate = yearlyReturnRates?.[yearIndex] ?? planReturnRate;
      // How far this year's return lands from the plan's. Accounts with their own
      // rate move by it too, so a simulated bad year reaches every investment.
      const returnSurprise = returnRate - planReturnRate;
      const accountReturn = (ownRate: number | undefined) =>
        Math.max(-1, ownRate != null ? ownRate + returnSurprise : returnRate);

      // ── Spending gives way when savings are low ───────────────────────────────
      let badMarketCut = 0;
      if (badMarkets && !isWorking) {
        savingsAtRetirement ??= openingSavings;
        // Taken as a drop, so that it also works for a household that retires owing more than it has.
        const drop = Math.abs(savingsAtRetirement) * (1 - badMarkets.below);
        if (openingSavings < savingsAtRetirement - drop) badMarketCut = badMarkets.cut;
      }
      const spendingShare = (1 - laterCut) * (1 - badMarketCut);

      // ── Contributions ─────────────────────────────────────────────────────────
      if (input.tfsaRoom && yearIndex > 0) {
        tfsaRoom += tfsaAnnualLimit * input.tfsaRoom.people + tfsaRoomRestored;
      }
      const tfsaContribution = Math.min(plannedTfsa, tfsaRoom);
      tfsaRoom -= tfsaContribution;
      // The RRIF minimum is set on the balance at the start of the year.
      const rrspOpening = rrsp;
      rrsp += rrspContribution;
      tfsa += tfsaContribution;

      // ── Pre-retirement deductions ─────────────────────────────────────────────
      // RRSP contributions reduce taxable income (CRA deduction).
      // TFSA contributions come from after-tax take-home pay — they are a cash
      // cost that reduces the amount available for expenses and non-reg savings.
      // Both are zero during retirement (no new contributions made).
      const rrspDeduction = rrspContribution;
      const tfsaCashCost  = tfsaContribution;

      // ── Investment growth (before withdrawals) ────────────────────────────────
      // Each account can use its own return rate. When a per-account rate is not
      // supplied the glide-path-aware `returnRate` is used as the default.
      // The cash/savings bucket grows at the lower `cashSavingsRate`.
      const nonRegRate = accountReturn(input.nonRegReturnRate);
      rrsp   *= 1 + accountReturn(input.rrspReturnRate);
      tfsa   *= 1 + accountReturn(input.tfsaReturnRate);
      // Market value grows; ACB does not (unrealised gains accumulate)
      const nonRegGrowth = nonReg * nonRegRate; // growth this year
      // Income paid out is reinvested, so it raises the cost as well as the value.
      let nonRegIncome = nonReg * Math.max(0, input.nonRegIncomeYield ?? 0);
      nonRegAcb += nonRegIncome;
      nonReg += nonRegGrowth;
      cash   *= 1 + cashSavingsRate;
      if (alone && yearIndex === lastYearTogether + 1) {
        cash += Math.max(0, survivorCase?.lifeInsurance ?? 0) * inflationFactor;
      }

      // ── Non-registered annual tax drag ────────────────────────────────────────
      // Tax on interest/dividends/realised gains accrued during the year. The drag
      // is that tax: it comes off the non-reg balance and is not counted again as
      // taxable income below (doing both charged the same tax twice).
      let nonRegTaxDrag = nonRegGrowth > 0 ? nonRegGrowth * nonRegTaxDragRate : 0;
      if (nonRegTaxDrag > 0) {
        nonReg -= nonRegTaxDrag;
      }

      // ── Investment loans, with the accounts they bought ───────────────────────
      let loanRepaidFromPayouts = 0;
      let loanRepaidFromSales = 0;
      let loanSaleGain = 0; // taxable part of selling to clear a loan
      if (loans.length > 0) {
        let regularPayments = 0;
        const claims: Record<string, number> = { ...deductibleInterestLine.byMember };
        let claimed = deductibleInterestLine.household;
        loans.forEach((loan, i) => {
          const step = stepInvestmentLoan(loan, loanStates[i], {
            age, returnRate: nonRegRate, taxDragRate: nonRegTaxDragRate, incomeYield: input.nonRegIncomeYield ?? 0,
          });
          debtPayments += step.payment;
          regularPayments += step.payment - step.payoff;
          debtInterest += step.interest;
          nonRegIncome += step.income;
          nonRegTaxDrag += step.taxDrag;
          loanRepaidFromPayouts += step.repaidFromPayouts;
          loanRepaidFromSales += step.repaidFromSale;
          loanSaleGain += step.gain * CAPITAL_GAINS_INCLUSION_RATE;
          claimed -= step.deductibleInterest;
          for (const id in loanClaims[i]) claims[id] = (claims[id] ?? 0) - step.deductibleInterest * loanClaims[i][id];
        });
        deductibleInterestLine = memberLine('deductibleInterest', claimed, claims);
        livingExpenses = Math.max(0, levelIncome ? spendingBeforeRules - regularPayments : spendingBeforeRules) * spendingShare;
        expenses = livingExpenses + debtPayments;
      } else if (badMarketCut > 0) {
        livingExpenses = Math.max(0, spendingBeforeRules) * spendingShare;
        expenses = livingExpenses + debtPayments;
      }

      // ── Property sold this year ───────────────────────────────────────────────
      nonReg += propertySaleProceeds;
      nonRegAcb += propertySaleProceeds;

      // ── RRIF mandatory minimum ────────────────────────────────────────────────
      // Once the RRSP is converted to a RRIF (default age 71), CRA requires a
      // minimum annual withdrawal whether or not income is needed. Each person's
      // part of the balance follows their own age.
      const rrifMinimum = round(rrspOpening * rrifMinimumRate);
      const forcedRrspWithdrawal = Math.min(rrifMinimum, rrsp);

      // ── Estimate shortfall to determine additional withdrawals ────────────────
      // First-pass: estimate tax on known income (excl. any shortfall withdrawals)
      // to determine how much more we need to draw down.
      //
      // Pre-retirement: taxable income is reduced by the RRSP deduction.
      // Estimated available cash = gross income − RRSP redirect − TFSA cash cost − CPP and EI − tax.
      const knownOther = perMember && !(input.memberIncomeSources && input.memberIncomeSources.length > 0)
        ? employmentIncome / Math.max(1, members.length)
        : null;
      const knownLines: IncomeLine[] = [
        memberLine('other', employmentIncome, Object.fromEntries(
          members.map((m) => [m.id, knownOther ?? memberOtherIncome[m.id] ?? 0]),
        )),
        memberLine('cpp', cppIncome, memberCpp),
        memberLine('oas', oasBenefitGross, memberOasGross),
        sharedLine('rrspWithdrawal', forcedRrspWithdrawal, rs),
        sharedLine('rrspDeduction', -rrspDeduction, rs),
        sharedLine('investmentIncome', nonRegIncome, nonRegShares),
        sharedLine('capitalGain', propertyGain + loanSaleGain, nonRegShares),
        deductibleInterestLine,
        payrollDeductionLine,
      ];
      const knownTaxableIncome = householdTaxableIncome(knownLines);
      let estimatedTaxOnKnown: number;
      if (perMember) {
        // Each person pays tax on their own known income, so a two-earner
        // household isn't estimated as one person with both salaries.
        estimatedTaxOnKnown = members.reduce((sum, m) => {
          const known = memberTaxableIncome(knownLines, m.id);
          const myAge = memberYears[m.id].age;
          return sum + calculateTaxOwed(known, (m.province ?? province) as Province, taxIndex, {
            age: myAge,
            eligiblePensionIncome:
              (memberEligiblePension[m.id] ?? 0) + (myAge >= 65 ? forcedRrspWithdrawal * (rs[m.id] ?? 0) : 0),
            ...memberPayrollCredits[m.id],
          }, currentYear).totalTax;
        }, 0);
      } else {
        estimatedTaxOnKnown = calculateTaxOwed(knownTaxableIncome, province, taxIndex, {
          age,
          eligiblePensionIncome: householdEligiblePension + (age >= 65 ? forcedRrspWithdrawal : 0),
          ...householdPayrollCredits,
        }, currentYear).totalTax;
      }
      // Net spendable cash from known income sources (after tax and redirected amounts).
      // Shortfall = gap between expenses and what income alone can cover; withdrawals make up the rest.
      const estimatedGrossKnown = employmentIncome + cppIncome + oasBenefitGross + forcedRrspWithdrawal;
      const estimatedNetKnown = estimatedGrossKnown - estimatedTaxOnKnown - rrspDeduction - tfsaCashCost - payrollContributions;
      const estimatedShortfall = Math.max(0, expenses - estimatedNetKnown);

      // ── Discretionary withdrawals (shortfall above RRIF minimum) ─────────────
      // Dispatches to the configured withdrawal strategy. RRIF minimums are always
      // honoured first; the strategy determines voluntary draw ordering.
      // Headroom is what can come out of the RRSP before OAS clawback starts, after
      // every other income of the year (pensions and rent as well as CPP and OAS).
      const rrspHeadroom = !isWorking
        ? Math.max(
            0,
            figures.oas.clawbackThreshold * taxIndex * (perMember ? Math.max(1, adultCount - (alone ? 1 : 0)) : 1)
              - knownTaxableIncome,
          )
        : 0;

      // ── Settle the year: withdrawals, capital gains, OAS clawback and tax ─────
      // Withdrawals are sized to the pre-tax shortfall first. Tax on those
      // withdrawals (RRSP income, capital gains, OAS clawback) then leaves a gap,
      // so the shortfall is raised by that gap and the year is settled again until
      // expenses are covered or the accounts have nothing more to give. Nothing is
      // taken out of the balances until the final pass.
      const spendableWithSavings = loans.reduce(
        (sum, loan, i) => (loan.investment.sell === 'last' ? sum : sum + spendableFrom(loan, loanStates[i])), 0,
      );
      const settleYear = (shortfall: number) => {
        const drawn = applyWithdrawalStrategy({
          shortfall,
          cash, rrsp, tfsa, nonReg: nonReg + spendableWithSavings,
          forcedRrspWithdrawal, rrspHeadroom,
          isWorking, strategy,
          benefitsStarted,
          customOrder: input.withdrawalOrder,
        });
        const { cashW, rrspW, tfsaW } = drawn;
        // Savings with no loan go first: selling them repays nothing and keeps the deduction whole.
        const savingsW = Math.min(drawn.nonRegW, nonReg);
        let nonRegW = savingsW;
        let loanGain = 0;
        let repaid = 0;
        let loansAfter = loanStates;
        if (loans.length > 0) {
          let needed = drawn.nonRegW - savingsW;
          let neededLast = shortfall - cashW - (rrspW - forcedRrspWithdrawal) - tfsaW - drawn.nonRegW;
          loansAfter = loans.map((loan, i) => {
            const last = loan.investment.sell === 'last';
            const sale = sellForSpending(loan, loanStates[i], last ? neededLast : needed);
            if (last) neededLast -= sale.received;
            else needed -= sale.received;
            nonRegW += sale.received;
            loanGain += sale.gain;
            repaid += sale.repaid;
            return sale.state;
          });
        }

        // ACB reduces proportionally to the fraction of market value withdrawn.
        // Capital gains (50% inclusion) are added to taxable income.
        let capitalGain = 0;
        let acbAfter = nonRegAcb;
        if (savingsW > 0 && nonReg > 0) {
          const acbReductionRatio = Math.min(savingsW / nonReg, 1);
          const acbReduced = nonRegAcb * acbReductionRatio;
          const grossGain  = savingsW - acbReduced;
          capitalGain = Math.max(0, grossGain) * CAPITAL_GAINS_INCLUSION_RATE;
          acbAfter = Math.max(0, nonRegAcb - acbReduced);
        }
        capitalGain += loanGain * CAPITAL_GAINS_INCLUSION_RATE + loanSaleGain;

        // Every taxable item of the year except OAS, which depends on the clawback.
        const lines: IncomeLine[] = [
          memberLine('other', employmentIncome, memberOtherIncome),
          memberLine('cpp', cppIncome, memberCpp),
          sharedLine('rrspWithdrawal', rrspW, memberShares?.rrsp ?? {}),
          sharedLine('rrspDeduction', -rrspDeduction, memberShares?.rrsp ?? {}),
          sharedLine('capitalGain', capitalGain + propertyGain, nonRegShares),
          sharedLine('investmentIncome', nonRegIncome, nonRegShares),
          deductibleInterestLine,
          payrollDeductionLine,
        ];

        // Per person: tax, OAS clawback and pension splitting for each member. The clawback is based on
        // total net income, including RRIF withdrawals and the OAS itself.
        let memberTax: MemberTaxResult[] | null = null;
        if (perMember && memberShares) {
          const sh = memberShares;
          memberTax = taxMembersWithPensionSplitting(
            members.map((m) => {
              const my = memberYears[m.id];
              const memberRrspW = rrspW * (sh.rrsp[m.id] ?? 0);
              return {
                id: m.id,
                province: (m.province ?? province) as Province,
                age: my.age,
                adult: my.adult,
                incomeBeforeOas: memberIncome(lines, m.id),
                eligiblePension: (memberEligiblePension[m.id] ?? 0) + (my.age >= 65 ? memberRrspW : 0),
                oasGross: memberOasGross[m.id],
                oasStartAge: m.oasStartAge ?? input.oasStartAge,
                oasResidencyYears: m.oasResidencyYears ?? input.oasResidencyYears,
                ...memberPayrollCredits[m.id],
              };
            }),
            taxIndex,
            currentYear,
          );
        }

        const oas = memberTax
          ? memberTax.reduce((s, r) => s + r.oas, 0)
          : age >= input.oasStartAge
            ? calculateOasBenefit({
                startAge: input.oasStartAge,
                yearsOfResidency: input.oasResidencyYears,
                netIncome: householdTaxableIncome([...lines, memberLine('oas', oasBenefitGross, {})]),
                age,
                indexFactor: taxIndex,
                year: currentYear,
              })
            : 0;

        // Total gross cash received (for display / charting) — does NOT include the RRSP
        // redirect since that money flowed directly to the RRSP account, never the wallet.
        // Cash withdrawal is included: it is post-tax savings being spent down.
        const gross = employmentIncome + cppIncome + oas + rrspW + tfsaW + cashW + nonRegW;

        let tax: Pick<TaxResult, 'federalTax' | 'provincialTax' | 'totalTax'>;
        // Built only for the pass that is kept.
        let breakdown: () => ProjectionYear['memberBreakdown'] = () => undefined;

        if (memberTax && memberShares) {
          const sh = memberShares;
          const taxed = memberTax;
          breakdown = () => members.map((m, idx) => {
            const r = taxed[idx];
            const memberRrspW = rrspW * (sh.rrsp[m.id] ?? 0);
            const memberTfsaW = tfsaW * (sh.tfsa[m.id] ?? 0);
            const memberNonRegW = nonRegW * (sh.nonReg[m.id] ?? 0);
            const memberCashW = cashW * (sh.cash[m.id] ?? 0);
            return {
              memberId: m.id,
              memberName: m.name,
              province: m.province,
              income: round(
                (memberOtherIncome[m.id] ?? 0) + memberCpp[m.id] + r.oas +
                  memberRrspW + memberTfsaW + memberNonRegW + memberCashW,
              ),
              rrspWithdrawal: round(memberRrspW),
              tfsaWithdrawal: round(memberTfsaW),
              nonRegWithdrawal: round(memberNonRegW),
              cashWithdrawal: round(memberCashW),
              tax: round(r.tax),
              cppIncome: round(memberCpp[m.id]),
              oasIncome: round(r.oas),
              oasClawback: round(r.oasClawback),
              pensionSplit: round(r.pensionSplit),
            };
          });
          const totalMemberTax = memberTax.reduce((s, r) => s + r.tax, 0);
          const federal = memberTax.reduce((s, r) => s + r.federalTax, 0);
          tax = { totalTax: totalMemberTax, federalTax: federal, provincialTax: totalMemberTax - federal };
        } else if (memberShares) {
          const { rrsp: rrspShares, tfsa: tfsaShares, cash: cashShares } = memberShares;
          // Members without ages: the first member receives CPP and OAS.
          const firstId = members[0].id;
          const legacyLines = [
            ...lines.filter((l) => l.kind !== 'cpp'),
            memberLine('cpp', cppIncome, { [firstId]: cppIncome }),
            memberLine('oas', oas, { [firstId]: oas }),
          ];

          let federalApprox = 0;
          const byMember = members.map((m, idx) => {
            const memberRrspW = rrspW * (rrspShares[m.id] ?? 0);
            const memberTfsaW = tfsaW * (tfsaShares[m.id] ?? 0);
            const memberNonRegW = nonRegW * (nonRegShares[m.id] ?? 0);
            const memberCashW = cashW * (cashShares[m.id] ?? 0);
            const memberCpp = idx === 0 ? cppIncome : 0;
            const memberOas = idx === 0 ? oas : 0;
            const memberTaxable = memberTaxableIncome(legacyLines, m.id);
            const memberTaxResult = calculateTaxOwed(memberTaxable, m.province ?? input.province, taxIndex, {
              age,
              eligiblePensionIncome: (memberEligiblePension[m.id] ?? 0) + (age >= 65 ? memberRrspW : 0),
              ...memberPayrollCredits[m.id],
            }, currentYear);
            federalApprox += memberTaxResult.federalTax;
            const memberIncome =
              (memberOtherIncome[m.id] ?? 0) +
              memberCpp +
              memberOas +
              memberRrspW +
              memberTfsaW +
              memberNonRegW +
              memberCashW;

            return {
              memberId: m.id,
              memberName: m.name,
              province: m.province,
              income: round(memberIncome),
              rrspWithdrawal: round(memberRrspW),
              tfsaWithdrawal: round(memberTfsaW),
              nonRegWithdrawal: round(memberNonRegW),
              cashWithdrawal: round(memberCashW),
              tax: round(memberTaxResult.totalTax),
            };
          });

          breakdown = () => byMember;
          const totalMemberTax = byMember.reduce((sum, m) => sum + m.tax, 0);
          tax = {
            totalTax: totalMemberTax,
            federalTax: federalApprox,
            provincialTax: totalMemberTax - federalApprox,
          };
        } else {
          // The household taxed as one person, on every taxable source.
          tax = calculateTaxOwed(householdTaxableIncome([...lines, memberLine('oas', oas, {})]), province, taxIndex, {
            age,
            eligiblePensionIncome: householdEligiblePension + (age >= 65 ? rrspW : 0),
            ...householdPayrollCredits,
          }, currentYear);
        }

        // Net cash available for spending:
        //   Pre-retirement: gross received − tax − RRSP redirect − TFSA contribution cost − CPP and EI
        //   Retirement:     rrspDeduction=tfsaCashCost=0, so same as gross − tax
        const net = gross - tax.totalTax - rrspDeduction - tfsaCashCost - payrollContributions;

        return { cashW, rrspW, tfsaW, nonRegW, savingsW, loansAfter, repaid, capitalGain, acbAfter, oas, gross, tax, breakdown, net };
      };

      let shortfallTarget = estimatedShortfall;
      let settled = settleYear(shortfallTarget);
      for (let pass = 0; pass < MAX_SETTLE_PASSES; pass++) {
        const gap = expenses - settled.net;
        if (gap <= SETTLE_TOLERANCE) break;
        const next = settleYear(shortfallTarget + gap);
        const drawnBefore = settled.cashW + settled.rrspW + settled.tfsaW + settled.nonRegW;
        const drawnAfter  = next.cashW + next.rrspW + next.tfsaW + next.nonRegW;
        if (drawnAfter <= drawnBefore + SETTLE_TOLERANCE) break; // nothing more to draw
        shortfallTarget += gap;
        settled = next;
      }

      const cashWithdrawal   = settled.cashW;
      const rrspWithdrawal   = settled.rrspW;
      const tfsaWithdrawal   = settled.tfsaW;
      const nonRegWithdrawal = settled.nonRegW;
      const nonRegCapitalGain = settled.capitalGain;
      nonRegAcb = settled.acbAfter;

      tfsa   -= tfsaWithdrawal;
      tfsaRoomRestored = tfsaWithdrawal;
      cash   -= cashWithdrawal;
      rrsp   -= rrspWithdrawal;
      nonReg -= settled.savingsW;
      if (nonReg < 0) nonReg = 0;
      let loanAccountValue = 0;
      let loanAccountCost = 0;
      let loanOwed = 0;
      settled.loansAfter.forEach((state, i) => {
        loanStates[i] = state;
        loanAccountValue += state.value;
        loanAccountCost += state.cost;
        loanOwed += state.owed;
      });
      loanRepaidFromSales += settled.repaid;
      liabilityBalance += loanOwed;

      const oasIncome = settled.oas;
      const oasClawback = round(Math.max(0, oasBenefitGross - oasIncome));
      const totalIncome = settled.gross;
      const taxResult = settled.tax;
      const memberBreakdown = settled.breakdown();
      const netIncome = settled.net;
      const netCashFlow = netIncome - expenses;

      // ── Reinvest surplus ──────────────────────────────────────────────────────
      // By default surplus accumulates in the cash/savings bucket (conservative).
      // When `investSurplus: true` the surplus is directly invested in non-reg;
      // otherwise the planned non-registered contribution is, as far as it goes.
      const surplusAmount = Math.max(0, netCashFlow);
      // TFSA money that found no room is invested here too, or repays a loan that asks for it.
      const plannedNonReg = isSaving ? Math.max(0, input.nonRegContribution ?? 0) * inflationFactor : 0;
      const spareTfsa = isSaving ? plannedTfsa - tfsaContribution : 0;
      let loanRepaidFromSavings = 0;
      loans.forEach((loan, i) => {
        if (loan.investment.spareSavings !== 'repay-loan') return;
        const left = Math.min(surplusAmount - plannedNonReg, spareTfsa) - loanRepaidFromSavings;
        const repaid = Math.min(Math.max(0, left), loanStates[i].owed);
        loanStates[i] = { ...loanStates[i], owed: loanStates[i].owed - repaid };
        loanRepaidFromSavings += repaid;
      });
      loanOwed -= loanRepaidFromSavings;
      liabilityBalance -= loanRepaidFromSavings;
      const surplusKept = surplusAmount - loanRepaidFromSavings;
      const surplusToNonReg = investSurplus
        ? surplusKept
        : Math.min(surplusKept, plannedNonReg + spareTfsa - loanRepaidFromSavings);
      const surplusToCash   = surplusKept - surplusToNonReg;
      if (surplusToNonReg > 0) {
        nonRegAcb += surplusToNonReg; // new money enters non-reg at cost basis
        nonReg    += surplusToNonReg;
      }
      if (surplusToCash > 0) cash += surplusToCash;

      // ── Contribution room diagnostics ─────────────────────────────────────────
      // RRSP room generated this year ≈ 18 % of employment income, capped at indexed annual limit
      const rrspRoomThisYear = isWorking
        ? Math.min(
            employmentIncome * RRSP_RULES.contributionRateOfEarnedIncome,
            figures.rrspMaxContribution * taxIndex,
          )
        : 0;
      const unusedRrspRoom = round(Math.max(0, rrspRoomThisYear - rrspContribution));
      const unusedTfsaRoom = isWorking
        ? round(Math.max(0, tfsaAnnualLimit - tfsaContribution))
        : 0;

      openingSavings = (rrsp + tfsa + nonReg + loanAccountValue + cash - liabilityBalance) / (inflationFactor * (1 + input.inflationRate));

      years.push({
        year,
        age,
        grossIncome: round(totalIncome),
        employmentIncome: round(employmentIncome),
        cppIncome: round(cppIncome),
        oasIncome: round(oasIncome),
        rrspWithdrawal: round(rrspWithdrawal),
        tfsaWithdrawal: round(tfsaWithdrawal),
        nonRegWithdrawal: round(nonRegWithdrawal),
        otherIncome: round(employmentIncome),
        totalIncome: round(totalIncome),
        federalTax: round(taxResult.federalTax),
        provincialTax: round(taxResult.provincialTax),
        totalTax: round(taxResult.totalTax),
        payrollContributions: round(payrollContributions),
        netIncome: round(netIncome),
        expenses: round(expenses),
        netCashFlow: round(netCashFlow),
        livingExpenses: round(livingExpenses),
        debtPayments: round(debtPayments),
        debtInterest: round(debtInterest),
        liabilityBalance: round(liabilityBalance),
        rrspBalance: round(rrsp),
        tfsaBalance: round(tfsa),
        nonRegBalance: round(nonReg + loanAccountValue),
        cashBalance: round(cash),
        totalNetWorth: round(rrsp + tfsa + nonReg + loanAccountValue + cash - liabilityBalance),
        // Diagnostic / allocation fields
        rrifMinimum: round(rrifMinimum),
        oasClawback: round(oasClawback),
        nonRegTaxDrag: round(nonRegTaxDrag),
        nonRegIncome: round(nonRegIncome),
        propertyValue: round(propertyValue),
        propertySaleProceeds: round(propertySaleProceeds),
        appliedReturnRate: returnRate,
        spendingFactor,
        rrspContributionYear: round(rrspContribution),
        tfsaContributionYear: round(tfsaContribution),
        surplusToNonReg: round(surplusToNonReg),
        surplusToCash: round(surplusToCash),
        cashWithdrawal: round(cashWithdrawal),
        unusedRrspRoom: round(unusedRrspRoom),
        unusedTfsaRoom: round(unusedTfsaRoom),
        // ACB / capital gains fields
        nonRegAcb: round(nonRegAcb + loanAccountCost),
        nonRegCapitalGain: round(nonRegCapitalGain),
        ...(loans.length > 0
          ? {
              investmentLoanBalance: round(loanOwed),
              investmentLoanAccount: round(loanAccountValue),
              loanRepaidFromPayouts: round(loanRepaidFromPayouts),
              loanRepaidFromSales: round(loanRepaidFromSales),
              loanRepaidFromSavings: round(loanRepaidFromSavings),
            }
          : {}),
        withdrawalStrategy: strategy,
        ...(badMarketCut > 0 ? { spendingCutForMarkets: true } : {}),
        memberBreakdown,
      });
    }

    return years;
  };
}

/**
 * Index of the first year in which the plan runs short, or -1 if it never does.
 *
 * Withdrawals stop at each account's balance, so savings never go below zero
 * on their own. A plan runs short when income and every account together can
 * no longer cover the year's spending and tax: the year ends with a negative
 * net cash flow, before or after retirement. A negative savings balance
 * (possible only from unusual input) also counts as running short. Debt does
 * not: net worth can be below zero while a mortgage is being paid down.
 */
export function firstShortfallYearIndex(
  projection: ProjectionYear[],
  tolerance = 1,
): number {
  return projection.findIndex(
    (yr) =>
      yr.totalNetWorth + (yr.liabilityBalance ?? 0) < 0 ||
      yr.netCashFlow < -tolerance,
  );
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
