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
const recordChangeSchema = z.strictObject({
  annualAmount: z.number().min(0).optional(),
  startAge: z.number().int().min(0).max(120).optional(),
  endAge: z.number().int().min(0).max(120).optional(),
});

/** When one member starts each benefit; an unset one follows the scenario's `cppStartAge` or `oasStartAge`. */
const benefitStartsSchema = z.strictObject({
  cppStartAge: z.number().int().min(60).max(70).optional(),
  oasStartAge: z.number().int().min(65).max(70).optional(),
});

/**
 * How a scenario pays one debt down (ADR 0021). An unset field keeps what the debt records. The
 * first four need a debt linked to the account it bought.
 */
const loanPlanSchema = z.strictObject({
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

/**
 * Everything a scenario can assume (ADR 0027). This is the one list: the engine's builder reads
 * these names, the Scenarios page edits them, the API checks a saved scenario against them, and
 * `planChangesSchema` below takes its part from them. Nothing has a default here, because an
 * assumption that is left out must stay left out: the builder fills it and says that it did.
 */
export const scenarioParametersSchema = z.strictObject({
  /** The primary member's; everyone else's is in `memberRetirementAges`. */
  retirementAge: z.number().int().min(50).max(80).optional(),
  /** Retirement ages of members other than the primary one, by member id, in this scenario only. */
  memberRetirementAges: z.record(z.string(), z.number().int().min(50).max(80)).optional(),
  lifeExpectancy: z.number().int().min(70).max(110).optional(),
  /** Yearly return of savings before inflation, unless an account has its own rate. */
  expectedReturnRate: z.number().min(-0.1).max(0.3).optional(),
  /** How far returns swing from year to year in the market trials. */
  volatility: z.number().min(0).max(1).optional(),
  /** Share of the savings in stocks, for the runs through market history. */
  equityFraction: z.number().min(0).max(1).optional(),
  inflationRate: z.number().min(0).max(0.2).optional(),
  cppStartAge: z.number().int().min(60).max(70).optional(),
  oasStartAge: z.number().int().min(65).max(70).optional(),
  /** Members who start CPP or OAS at an age of their own in this scenario, by member id (ADR 0018). */
  memberBenefitStarts: z.record(z.string(), benefitStartsSchema).optional(),
  /** Yearly spending when the household has no recorded expenses. */
  annualExpenses: z.number().min(0).optional(),
  /**
   * What the household has to spend after tax in every retirement year, in today's dollars, in
   * place of its recorded spending (ADR 0020). Debt payments come out of it. Null: its own spending.
   */
  retirementIncome: z.number().min(0).nullable().optional(),
  /** Whether planned spending is kept from changing much from one retirement year to the next. */
  flexSpending: z.boolean().optional(),
  /** The least and most spending can be, as shares of the year before. */
  flexFloor: z.number().min(0).max(1).optional(),
  flexCeiling: z.number().min(1).max(10).optional(),
  /** When the household spends less (ADR 0022). Null: never. */
  spendingRules: spendingRulesSchema.nullable().optional(),
  /** From each age on, spending is multiplied by the latest factor that applies. */
  spendingPhases: z.array(spendingPhaseSchema).optional(),
  /** Age the RRSP becomes a RRIF, which has to be drawn down. The law's limit is 71. */
  rrifStartAge: z.number().int().min(40).max(71).optional(),
  /** Share of each year's non-registered growth withheld as tax, in place of taxing its payouts. */
  nonRegTaxDragRate: z.number().min(0).max(0.6).optional(),
  /** Dividends and interest of the non-registered accounts, as a share of their value. */
  nonRegIncomeYield: z.number().min(0).max(1).optional(),
  /** The return from each age on; `expectedReturnRate` applies before the first step. */
  glidePathSteps: z.array(glidePathStepSchema).optional(),
  /** Interest on bank accounts that have no rate of their own. */
  cashSavingsRate: z.number().min(0).max(0.15).optional(),
  /** Whether income left after spending is invested, rather than kept as cash. */
  investSurplus: z.boolean().optional(),
  /** Planned moves. Everyone's own province applies before the first (ADR 0026). */
  provinceChanges: z.array(provinceChangeSchema).optional(),
  withdrawalStrategy: z.enum(WITHDRAWAL_STRATEGY_IDS).optional(),
  /** Read only when `withdrawalStrategy` is 'custom'. */
  withdrawalOrder: z.array(z.enum(ACCOUNT_BUCKETS)).optional(),
  /** Incomes and expenses this scenario changes, by record id: a smaller pension for leaving early. */
  recordChanges: z.record(z.string(), recordChangeSchema).optional(),
  /** How this scenario pays debts down, by debt id (ADR 0021). */
  loanPlans: z.record(z.string(), loanPlanSchema).optional(),
});

/**
 * What one run of a household's plan may change for itself (ADR 0018): these of a scenario's
 * assumptions, laid over the stored ones and never stored. A name not listed is refused.
 */
export const planChangesSchema = scenarioParametersSchema.pick({
  retirementAge: true,
  memberRetirementAges: true,
  lifeExpectancy: true,
  expectedReturnRate: true,
  inflationRate: true,
  cppStartAge: true,
  oasStartAge: true,
  retirementIncome: true,
  /** Replaces the scenario's rules whole, so a rule left out is off. */
  spendingRules: true,
  memberBenefitStarts: true,
  recordChanges: true,
  loanPlans: true,
}).extend({
  withdrawalStrategy: z.enum(WITHDRAWAL_STRATEGY_IDS).exclude(['custom']).optional(),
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

