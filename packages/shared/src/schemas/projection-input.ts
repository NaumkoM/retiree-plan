import { z } from 'zod';
import { PROVINCES } from '../constants/canada.js';
import { ACCOUNT_BUCKETS, LOAN_PAYOUTS, LOAN_SELL, LOAN_SPARE_SAVINGS, LOAN_WHEN_SOLD, WITHDRAWAL_STRATEGY_IDS } from '../types/withdrawal.js';

/**
 * The projection engine's input, as one checked contract (ADR 0007).
 *
 * The engine's `CashFlowInput` type must stay equal to what this schema accepts: a type check
 * in the finance engine (`projection/input-contract.ts`) fails the build when they drift. The
 * API checks every posted body against it and answers 400 with the problems, instead of
 * running a projection that comes out NaN. The OpenAPI file `projection-input.schema.json` is
 * generated from it (`npm run -w @retiree-plan/shared openapi`).
 *
 * Bounds are wide on purpose: they catch wrong types, missing fields and nonsense such as a
 * negative balance, never a plan that is merely unusual.
 */

const amount = z.number().finite();
const nonNegative = z.number().finite().min(0);
const age = z.number().finite().min(0).max(130);
const rate = z.number().finite().min(-1).max(1);
const share = z.number().finite().min(0).max(1);
const province = z.enum(PROVINCES);

export const incomeSourceEntrySchema = z.object({
  annualAmount: amount,
  type: z.string().optional(),
  startAge: age.optional(),
  endAge: age.optional(),
  indexToInflation: z.boolean().optional(),
});

export const expenseEntrySchema = z.object({
  annualAmount: amount,
  startAge: age.optional(),
  endAge: age.optional(),
  indexToInflation: z.boolean().optional(),
  onTopOfIncome: z.boolean().optional(),
});

export const loanInvestmentSchema = z.object({
  value: nonNegative,
  costBasis: nonNegative.optional(),
  incomeYield: share.optional(),
  payouts: z.enum(LOAN_PAYOUTS).optional(),
  whenSold: z.enum(LOAN_WHEN_SOLD).optional(),
  sell: z.enum(LOAN_SELL).optional(),
  spareSavings: z.enum(LOAN_SPARE_SAVINGS).optional(),
});

export const liabilityEntrySchema = z.object({
  name: z.string().optional(),
  balance: nonNegative,
  interestRate: rate,
  annualPayment: nonNegative.optional(),
  payoffAge: age.optional(),
  interestDeductible: z.boolean().optional(),
  memberId: z.string().optional(),
  investment: loanInvestmentSchema.optional(),
});

export const memberDescriptorSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  province,
  currentAge: age.optional(),
  retirementAge: age.optional(),
  cppMonthlyAt65: nonNegative.optional(),
  cppStartAge: age.optional(),
  oasStartAge: age.optional(),
  oasResidencyYears: nonNegative.max(100).optional(),
});

export const propertyEntrySchema = z.object({
  name: z.string().optional(),
  value: nonNegative,
  annualAppreciation: rate.optional(),
  sellAtAge: age.optional(),
  netProceedsShare: share.optional(),
  costBasis: nonNegative.optional(),
  primaryResidence: z.boolean().optional(),
});

export const survivorCaseSchema = z.object({
  memberId: z.string().min(1),
  lastAge: age,
  spendingFactor: nonNegative.max(10).optional(),
  pensionShare: share.optional(),
  lifeInsurance: nonNegative.optional(),
});

export const memberIncomeSourceEntrySchema = incomeSourceEntrySchema.extend({
  memberId: z.string().min(1),
});

export const memberTypeShareTimelineEntrySchema = z.object({
  effectiveYear: z.number().int(),
  memberId: z.string().min(1),
  memberName: z.string().optional(),
  province: province.optional(),
  rrspShare: share,
  tfsaShare: share,
  nonRegShare: share,
  cashShare: share,
});

const cashFlowInputObject = z.object({
  currentAge: age,
  endAge: age,
  province,
  employmentIncome: amount,
  retirementAge: age,
  incomeSources: z.array(incomeSourceEntrySchema).optional(),
  memberIncomeSources: z.array(memberIncomeSourceEntrySchema).optional(),
  members: z.array(memberDescriptorSchema).optional(),
  memberTypeShareTimeline: z.array(memberTypeShareTimelineEntrySchema).optional(),
  annualExpenses: nonNegative,
  expenseEntries: z.array(expenseEntrySchema).optional(),
  inflationRate: rate,
  nominalReturnRate: rate,
  cppStartAge: age,
  cppBenefitFraction: share.optional(),
  oasStartAge: age,
  oasResidencyYears: nonNegative.max(100).optional(),
  rrspBalance: nonNegative,
  tfsaBalance: nonNegative,
  nonRegBalance: nonNegative,
  rrspContribution: nonNegative.optional(),
  tfsaContribution: nonNegative.optional(),
  tfsaRoom: z.object({ unused: nonNegative, people: nonNegative.max(20) }).optional(),
  nonRegContribution: nonNegative.optional(),
  rrifConversionAge: age.optional(),
  nonRegTaxDragRate: share.optional(),
  nonRegIncomeYield: share.optional(),
  glidePathSteps: z.array(z.object({ age, returnRate: rate })).optional(),
  spendingPhases: z.array(z.object({ fromAge: age, factor: nonNegative.max(10) })).optional(),
  provinceChanges: z.array(z.object({ fromAge: age, province })).optional(),
  yearlyReturnRates: z.array(rate).optional(),
  cashBalance: nonNegative.optional(),
  cashSavingsRate: rate.optional(),
  investSurplus: z.boolean().optional(),
  rrspReturnRate: rate.optional(),
  tfsaReturnRate: rate.optional(),
  nonRegReturnRate: rate.optional(),
  withdrawalStrategy: z.enum(WITHDRAWAL_STRATEGY_IDS).optional(),
  withdrawalOrder: z.array(z.enum(ACCOUNT_BUCKETS)).optional(),
  retirementIncome: z.number().min(0).optional(),
  nonRegInitialAcb: nonNegative.optional(),
  flexSpendingEnabled: z.boolean().optional(),
  flexSpendingFloor: nonNegative.optional(),
  flexSpendingCeiling: nonNegative.optional(),
  spendingRules: z.object({
    badMarkets: z.object({ cut: share, below: share }).optional(),
    later: z.object({ cut: share, fromAge: age }).optional(),
  }).optional(),
  liabilities: z.array(liabilityEntrySchema).optional(),
  survivorCase: survivorCaseSchema.optional(),
  properties: z.array(propertyEntrySchema).optional(),
});

const monteCarloInputObject = cashFlowInputObject.extend({
  trials: z.number().int().min(1).max(100_000).optional(),
  meanReturn: rate.optional(),
  stdDevReturn: share.optional(),
  seed: z.number().int().optional(),
});

/**
 * Plans come from a database where an unset field is null (a source with no start age). The
 * engine treats null and a missing field alike, so the contract does too: nulls are dropped
 * before checking, and a required field that is null is reported as missing.
 */
function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).filter(([, item]) => item !== null).map(([key, item]) => [key, withoutNulls(item)]),
    );
  }
  return value;
}

export const cashFlowInputSchema = z.preprocess(withoutNulls, cashFlowInputObject);
export const monteCarloInputSchema = z.preprocess(withoutNulls, monteCarloInputObject);

export type CashFlowInputContract = z.infer<typeof cashFlowInputSchema>;
export type MonteCarloInputContract = z.infer<typeof monteCarloInputSchema>;

/** The problems in a body that does not match, one line each: "path: message". */
export function describeContractIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${issue.path.join('.') || '(body)'}: ${issue.message}`);
}

/**
 * The JSON Schema the OpenAPI file points at, made from the contract itself, so the published
 * spec can never fall behind it. `tests/projection-input.test.ts` fails when the committed
 * `packages/openapi/projection-input.schema.json` differs; refresh it with
 * `npm run -w @retiree-plan/shared openapi`.
 */
export function projectionInputJsonSchema(): Record<string, unknown> {
  const draft = (schema: z.ZodType) => {
    const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io: 'input', target: 'draft-2020-12' }) as Record<string, unknown>;
    return rest;
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'RetireePlan projection input (generated from packages/shared/src/schemas/projection-input.ts; do not edit)',
    $defs: {
      CashFlowInput: draft(cashFlowInputObject),
      MonteCarloInput: draft(monteCarloInputObject),
    },
  };
}
