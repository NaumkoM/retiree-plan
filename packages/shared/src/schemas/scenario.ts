import { z } from 'zod';
import { WITHDRAWAL_STRATEGY_IDS, ACCOUNT_BUCKETS, LOAN_PAYOUTS, LOAN_SELL, LOAN_SPARE_SAVINGS, LOAN_WHEN_SOLD } from '../types/withdrawal.js';
import { PROVINCES } from '../constants/canada.js';

/** A single glide-path step: at `age`, switch the portfolio return rate to `returnRate`. */
const glidePathStepSchema = z.object({
  age: z.number().int().min(18).max(100),
  returnRate: z.number().min(-0.1).max(0.3),
});

/** A spending-phase multiplier: from `fromAge` onward, multiply household expenses by `factor`. */
const spendingPhaseSchema = z.object({
  fromAge: z.number().int().min(18).max(100),
  factor: z.number().min(0).max(2),
});

/** A province move: from `fromAge` onward, tax is calculated for `province`. */
const provinceChangeSchema = z.object({
  fromAge: z.number().int().min(18).max(110),
  province: z.enum(PROVINCES),
});

/** What one scenario changes about a stored income or expense; unset fields keep the stored value. */
const recordChangeSchema = z.object({
  annualAmount: z.number().min(0).optional(),
  startAge: z.number().int().min(0).max(120).optional(),
  endAge: z.number().int().min(0).max(120).optional(),
});

/** When one member starts each benefit; an unset one follows the scenario's `cppStartAge` or `oasStartAge`. */
const benefitStartsSchema = z.object({
  cppStartAge: z.number().int().min(60).max(70).optional(),
  oasStartAge: z.number().int().min(65).max(70).optional(),
});

/**
 * How a scenario pays one debt down (ADR 0021). An unset field keeps what the debt records. The
 * first four need a debt linked to the account it bought.
 */
const loanPlanSchema = z.object({
  payouts: z.enum(LOAN_PAYOUTS).optional(),
  whenSold: z.enum(LOAN_WHEN_SOLD).optional(),
  sell: z.enum(LOAN_SELL).optional(),
  spareSavings: z.enum(LOAN_SPARE_SAVINGS).optional(),
  /** Age of the primary member when the rest is repaid. Null: never. */
  payoffAge: z.number().int().min(18).max(120).nullable().optional(),
  /** Yearly payment, interest included. Null: interest only. */
  annualPayment: z.number().min(0).nullable().optional(),
});

/** When a retired household spends less (ADR 0022). A rule that is null or missing is off. */
const spendingRulesSchema = z.strictObject({
  /** Spend `cut` less in a year that opens with savings under `below` of what they were at retirement. */
  badMarkets: z.strictObject({ cut: z.number().min(0).max(0.5), below: z.number().min(0.1).max(1) }).nullable().optional(),
  /** Spend `cut` less from the primary member's `fromAge` on. */
  later: z.strictObject({ cut: z.number().min(0).max(0.9), fromAge: z.number().int().min(50).max(110) }).nullable().optional(),
});

export const scenarioParametersSchema = z.object({
  retirementAge: z.number().int().min(50).max(80).optional(),
  lifeExpectancy: z.number().int().min(70).max(110).optional(),
  inflationRate: z.number().min(0).max(0.2).default(0.02),
  realReturnRate: z.number().min(-0.1).max(0.2).default(0.04),
  cppStartAge: z.number().int().min(60).max(70).default(70),
  oasStartAge: z.number().int().min(65).max(70).default(70),
  annualExpenses: z.number().min(0).optional(),
  /**
   * What the household has to spend after tax in every retirement year, in today's dollars, in
   * place of its recorded spending (ADR 0020). Debt payments come out of it. Null: its own spending.
   */
  retirementIncome: z.number().min(0).nullable().optional(),
  flexSpendingEnabled: z.boolean().default(false),
  flexSpendingFloor: z.number().min(0).optional(),
  flexSpendingCeiling: z.number().min(0).optional(),
  spendingRules: spendingRulesSchema.nullable().optional(),
  /**
   * Age at which the RRSP is converted to a RRIF and mandatory minimum
   * withdrawals begin. CRA deadline is the end of the year the owner turns 71.
   * Voluntary early conversion is allowed at any age; the typical range is
   * retirement age to 71. Default: 71.
   */
  rrifConversionAge: z.number().int().min(40).max(71).default(71).optional(),
  /**
   * Annual effective tax rate applied to non-registered portfolio growth.
   * Models the ongoing income tax on interest, dividends, and realized gains.
   * E.g. 0.25 means 25% of each year's non-reg growth is withheld as tax.
   * Default: 0.0 (off — backwards compatible).
   */
  nonRegTaxDragRate: z.number().min(0).max(0.6).default(0).optional(),
  /**
   * Portfolio return-rate glide path. Steps are sorted by age; the most recent
   * step at or before the current age is used. Falls back to `expectedReturnRate`
   * when no step matches.
   */
  glidePathSteps: z.array(glidePathStepSchema).optional(),
  /**
   * Per-phase expense multipliers applied on top of inflation.
   * E.g. [{fromAge: 65, factor: 0.85}] reduces spending 15% at retirement.
   * Multiple phases are supported; the most recent matching phase wins.
   */
  spendingPhases: z.array(spendingPhaseSchema).optional(),
  /**
   * Planned moves between provinces. The most recent move at or before the
   * current age sets the province used for tax; before the first move, the
   * primary member's province applies.
   */
  provinceChanges: z.array(provinceChangeSchema).optional(),
  /**
   * Annual return rate applied to the cash/savings bucket (bank accounts).
   * Models HISA or chequing interest. Default: 0.025 (2.5%).
   */
  cashSavingsRate: z.number().min(0).max(0.15).default(0.025).optional(),
  /**
   * When true, any income surplus after expenses is automatically reinvested
   * into the non-registered account. When false (default), surplus accumulates
   * in the cash savings bucket — a conservative, realistic assumption.
   */
  investSurplus: z.boolean().default(false).optional(),
  /**
   * Withdrawal strategy to apply in the projection engine.
   * Default: 'oas-optimized' (minimise OAS clawback — current behaviour).
   */
  withdrawalStrategy: z.enum(WITHDRAWAL_STRATEGY_IDS).default('oas-optimized').optional(),
  /**
   * Custom withdrawal priority order — only used when withdrawalStrategy = 'custom'.
   * Array of account bucket identifiers in preferred withdrawal order.
   */
  withdrawalOrder: z.array(z.enum(ACCOUNT_BUCKETS)).optional(),
  /**
   * Retirement ages of members other than the primary one, by member id, in this scenario only.
   * `retirementAge` is the primary member's.
   */
  memberRetirementAges: z.record(z.string(), z.number().int().min(50).max(80)).optional(),
  /** Members who start CPP or OAS at an age of their own in this scenario, by member id (ADR 0018). */
  memberBenefitStarts: z.record(z.string(), benefitStartsSchema).optional(),
  /** Incomes and expenses this scenario changes, by record id: a smaller pension for leaving early. */
  recordChanges: z.record(z.string(), recordChangeSchema).optional(),
  /** How this scenario pays debts down, by debt id (ADR 0021). */
  loanPlans: z.record(z.string(), loanPlanSchema).optional(),
});

/**
 * What one run of a household's plan changes for itself (ADR 0018): scenario parameters laid over
 * the stored scenario and never stored. Only what is named changes, so nothing here has a default,
 * and a name this list does not have is refused rather than ignored.
 */
export const planChangesSchema = z.strictObject({
  retirementAge: z.number().int().min(50).max(80).optional(),
  memberRetirementAges: z.record(z.string(), z.number().int().min(50).max(80)).optional(),
  lifeExpectancy: z.number().int().min(70).max(110).optional(),
  expectedReturnRate: z.number().min(-0.1).max(0.3).optional(),
  inflationRate: z.number().min(0).max(0.2).optional(),
  cppStartAge: z.number().int().min(60).max(70).optional(),
  oasStartAge: z.number().int().min(65).max(70).optional(),
  withdrawalStrategy: z.enum(WITHDRAWAL_STRATEGY_IDS).exclude(['custom']).optional(),
  retirementIncome: z.number().min(0).nullable().optional(),
  /** Replaces the scenario's rules whole, so a rule left out is off. Null: no rules. */
  spendingRules: spendingRulesSchema.nullable().optional(),
  memberBenefitStarts: z.record(z.string(), z.strictObject(benefitStartsSchema.shape)).optional(),
  recordChanges: z.record(z.string(), z.strictObject(recordChangeSchema.shape)).optional(),
  loanPlans: z.record(z.string(), z.strictObject(loanPlanSchema.shape)).optional(),
});

export const createScenarioSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(1000).optional(),
  householdId: z.string().min(1),
  parameters: scenarioParametersSchema,
});

export const updateScenarioSchema = createScenarioSchema.partial().omit({ householdId: true });

export type ScenarioParameters = z.infer<typeof scenarioParametersSchema>;
export type PlanChanges = z.infer<typeof planChangesSchema>;
export type LoanPlan = z.infer<typeof loanPlanSchema>;
export type SpendingRulesPlan = z.infer<typeof spendingRulesSchema>;
export type GlidePathStep = z.infer<typeof glidePathStepSchema>;
export type SpendingPhase = z.infer<typeof spendingPhaseSchema>;
export type ProvinceChange = z.infer<typeof provinceChangeSchema>;
export type CreateScenarioInput = z.infer<typeof createScenarioSchema>;
export type UpdateScenarioInput = z.infer<typeof updateScenarioSchema>;

