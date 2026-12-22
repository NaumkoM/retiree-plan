import {
  FEDERAL_TAX_BRACKETS,
  FEDERAL_BASIC_PERSONAL_AMOUNT,
  FEDERAL_BASIC_PERSONAL_AMOUNT_TOP,
  GOVERNMENT_FIGURES_YEAR,
  type Province,
} from '@retiree-plan/shared';

export interface TaxBracket {
  min: number;
  max: number;
  rate: number;
}

/**
 * Who is being taxed, for the credits that depend on it. Leave it out to get
 * only the basic personal amount, as before.
 */
export interface TaxCreditInput {
  /** Age at the end of the year. The age amount applies from 65. */
  age?: number;
  /**
   * Eligible pension income for the pension income amount: registered
   * pension and annuity income at any age, RRIF income from 65, including
   * any pension income split to this person.
   */
  eligiblePensionIncome?: number;
  /**
   * Base CPP contributions and EI premiums paid on earnings: a credit at the
   * lowest rate, federally and provincially.
   */
  payrollCreditAmount?: number;
  /** Canada employment amount: a federal credit only. */
  employmentAmount?: number;
}

/** Age amount and pension income amount for one jurisdiction. */
export interface SeniorCreditTable {
  /** Age amount before it is reduced for income. */
  ageAmount: number;
  /** Net income above which the age amount is reduced. */
  ageThreshold: number;
  /** Most eligible pension income the pension income amount covers. */
  pensionAmount: number;
  /** Extra age amount for 65 and over that is not reduced for income. */
  ageSupplement?: number;
}

/** The age amount falls by 15% of net income above the threshold, everywhere. */
export const AGE_AMOUNT_REDUCTION_RATE = 0.15;

/** Federal age and pension income amounts. */
export const FEDERAL_SENIOR_CREDITS: SeniorCreditTable = {
  ageAmount: 9_208,
  ageThreshold: 46_432,
  pensionAmount: 2_000,
};

/**
 * Provincial and territorial age and pension income amounts. Quebec
 * has its own system (a combined age, living-alone and retirement income
 * amount based on family income) and is left out. Nova Scotia's extra age
 * amount for low incomes is left out; Saskatchewan's senior supplement,
 * which is not reduced for income, is included.
 */
export const PROVINCIAL_SENIOR_CREDITS: Record<Province, SeniorCreditTable | null> = {
  AB: { ageAmount: 6_345, ageThreshold: 47_234, pensionAmount: 1_753 },
  BC: { ageAmount: 5_927, ageThreshold: 44_119, pensionAmount: 1_000 },
  MB: { ageAmount: 3_728, ageThreshold: 27_749, pensionAmount: 1_000 },
  NB: { ageAmount: 6_158, ageThreshold: 45_844, pensionAmount: 1_000 },
  NL: { ageAmount: 7_142, ageThreshold: 39_138, pensionAmount: 1_000 },
  NS: { ageAmount: 5_826, ageThreshold: 30_828, pensionAmount: 1_173 },
  NT: { ageAmount: 8_902, ageThreshold: 46_432, pensionAmount: 1_000 },
  NU: { ageAmount: 12_550, ageThreshold: 46_432, pensionAmount: 2_000 },
  ON: { ageAmount: 6_342, ageThreshold: 47_210, pensionAmount: 1_796 },
  PE: { ageAmount: 6_510, ageThreshold: 36_600, pensionAmount: 1_000 },
  QC: null,
  SK: { ageAmount: 5_901, ageThreshold: 43_927, pensionAmount: 1_000, ageSupplement: 2_569 },
  YT: { ageAmount: 9_208, ageThreshold: 46_432, pensionAmount: 2_000 },
};

/**
 * The age and pension income amounts this person can claim, before they are
 * turned into a credit at the lowest rate. Net income is taken to be the
 * same as taxable income.
 */
export function seniorCreditAmount(
  table: SeniorCreditTable | null | undefined,
  netIncome: number,
  credits: TaxCreditInput | undefined,
): number {
  if (!table || !credits) return 0;
  let amount = 0;
  if (credits.age != null && credits.age >= 65) {
    const reduction = Math.max(0, netIncome - table.ageThreshold) * AGE_AMOUNT_REDUCTION_RATE;
    amount += Math.max(0, table.ageAmount - reduction) + (table.ageSupplement ?? 0);
  }
  const pension = credits.eligiblePensionIncome ?? 0;
  if (pension > 0) amount += Math.min(pension, table.pensionAmount);
  return amount;
}

export interface TaxResult {
  federalTax: number;
  provincialTax: number;
  totalTax: number;
  effectiveRate: number;
  marginalRate: number;
}

/**
 * Calculate tax owed given a set of brackets and taxable income.
 * Applies brackets progressively — each bracket only applies to the
 * portion of income within its range.
 */
export function calculateBracketTax(income: number, brackets: readonly TaxBracket[]): number {
  if (income <= 0) return 0;

  let tax = 0;
  for (const bracket of brackets) {
    if (income <= bracket.min) break;
    const taxableInBracket = Math.min(income, bracket.max) - bracket.min;
    tax += taxableInBracket * bracket.rate;
  }
  return Math.max(0, tax);
}

/**
 * Federal basic personal amount at an income: the full amount up to the second-highest bracket,
 * then falling evenly to the top-bracket amount.
 */
export function federalBasicPersonalAmount(netIncome: number): number {
  const { min, max } = FEDERAL_TAX_BRACKETS[FEDERAL_TAX_BRACKETS.length - 2];
  const intoRange = Math.min(1, Math.max(0, (netIncome - min) / (max - min)));
  return (
    FEDERAL_BASIC_PERSONAL_AMOUNT -
    intoRange * (FEDERAL_BASIC_PERSONAL_AMOUNT - FEDERAL_BASIC_PERSONAL_AMOUNT_TOP)
  );
}

/**
 * Calculate federal income tax for a given taxable income, before Quebec's
 * abatement. Credits are worth the lowest bracket's rate.
 */
export function calculateFederalTax(
  taxableIncome: number,
  basicPersonalAmount: number = federalBasicPersonalAmount(taxableIncome),
  credits?: TaxCreditInput,
): number {
  const grossTax = calculateBracketTax(taxableIncome, FEDERAL_TAX_BRACKETS);
  const creditAmount =
    basicPersonalAmount +
    seniorCreditAmount(FEDERAL_SENIOR_CREDITS, taxableIncome, credits) +
    (credits?.payrollCreditAmount ?? 0) +
    (credits?.employmentAmount ?? 0);
  return Math.max(0, grossTax - creditAmount * FEDERAL_TAX_BRACKETS[0].rate);
}

/** Quebec residents pay this much less federal tax, because Quebec runs some federal programs. */
export const QUEBEC_ABATEMENT_RATE = 0.165;

/**
 * Provincial/territorial income tax brackets — all 13 PT.
 */
export const PROVINCIAL_TAX_BRACKETS: Record<Province, TaxBracket[]> = {
  ON: [
    { min: 0, max: 53_891, rate: 0.0505 },
    { min: 53_891, max: 107_785, rate: 0.0915 },
    { min: 107_785, max: 150_000, rate: 0.1116 },
    { min: 150_000, max: 220_000, rate: 0.1216 },
    { min: 220_000, max: Infinity, rate: 0.1316 },
  ],
  BC: [
    { min: 0, max: 50_363, rate: 0.056 },
    { min: 50_363, max: 100_728, rate: 0.077 },
    { min: 100_728, max: 115_648, rate: 0.105 },
    { min: 115_648, max: 140_430, rate: 0.1229 },
    { min: 140_430, max: 190_405, rate: 0.147 },
    { min: 190_405, max: 265_545, rate: 0.168 },
    { min: 265_545, max: Infinity, rate: 0.205 },
  ],
  AB: [
    { min: 0, max: 61_200, rate: 0.08 },
    { min: 61_200, max: 154_259, rate: 0.1 },
    { min: 154_259, max: 185_111, rate: 0.12 },
    { min: 185_111, max: 246_813, rate: 0.13 },
    { min: 246_813, max: 370_220, rate: 0.14 },
    { min: 370_220, max: Infinity, rate: 0.15 },
  ],
  QC: [
    { min: 0, max: 54_345, rate: 0.14 },
    { min: 54_345, max: 108_680, rate: 0.19 },
    { min: 108_680, max: 132_245, rate: 0.24 },
    { min: 132_245, max: Infinity, rate: 0.2575 },
  ],
  MB: [
    { min: 0, max: 47_000, rate: 0.108 },
    { min: 47_000, max: 100_000, rate: 0.1275 },
    { min: 100_000, max: Infinity, rate: 0.174 },
  ],
  SK: [
    { min: 0, max: 54_532, rate: 0.105 },
    { min: 54_532, max: 155_805, rate: 0.125 },
    { min: 155_805, max: Infinity, rate: 0.145 },
  ],
  NB: [
    { min: 0, max: 52_333, rate: 0.094 },
    { min: 52_333, max: 104_666, rate: 0.14 },
    { min: 104_666, max: 193_861, rate: 0.16 },
    { min: 193_861, max: Infinity, rate: 0.195 },
  ],
  NS: [
    { min: 0, max: 30_995, rate: 0.0879 },
    { min: 30_995, max: 61_991, rate: 0.1495 },
    { min: 61_991, max: 97_417, rate: 0.1667 },
    { min: 97_417, max: 157_124, rate: 0.175 },
    { min: 157_124, max: Infinity, rate: 0.21 },
  ],
  NL: [
    { min: 0, max: 44_678, rate: 0.087 },
    { min: 44_678, max: 89_354, rate: 0.145 },
    { min: 89_354, max: 159_528, rate: 0.158 },
    { min: 159_528, max: 223_340, rate: 0.178 },
    { min: 223_340, max: 285_319, rate: 0.198 },
    { min: 285_319, max: 570_638, rate: 0.208 },
    { min: 570_638, max: 1_141_275, rate: 0.213 },
    { min: 1_141_275, max: Infinity, rate: 0.218 },
  ],
  PE: [
    { min: 0, max: 33_928, rate: 0.095 },
    { min: 33_928, max: 65_820, rate: 0.1347 },
    { min: 65_820, max: 106_890, rate: 0.166 },
    { min: 106_890, max: 142_250, rate: 0.1762 },
    { min: 142_250, max: 200_000, rate: 0.19 },
    { min: 200_000, max: Infinity, rate: 0.2 },
  ],
  NT: [
    { min: 0, max: 53_003, rate: 0.059 },
    { min: 53_003, max: 106_009, rate: 0.086 },
    { min: 106_009, max: 172_346, rate: 0.122 },
    { min: 172_346, max: Infinity, rate: 0.1405 },
  ],
  NU: [
    { min: 0, max: 55_801, rate: 0.04 },
    { min: 55_801, max: 111_602, rate: 0.07 },
    { min: 111_602, max: 181_439, rate: 0.09 },
    { min: 181_439, max: Infinity, rate: 0.115 },
  ],
  YT: [
    { min: 0, max: 58_523, rate: 0.064 },
    { min: 58_523, max: 117_045, rate: 0.09 },
    { min: 117_045, max: 181_440, rate: 0.109 },
    { min: 181_440, max: 500_000, rate: 0.128 },
    { min: 500_000, max: Infinity, rate: 0.15 },
  ],
};

const PROVINCIAL_BASIC_PERSONAL: Record<Province, number> = {
  ON: 12_989,
  BC: 13_216,
  AB: 22_769,
  QC: 18_952,
  MB: 15_780,
  SK: 20_381,
  NB: 13_664,
  NS: 11_932,
  NL: 13_094,
  PE: 15_000,
  NT: 18_198,
  NU: 19_659,
  YT: 16_452,
};

/** Ontario surtax: a share of Ontario tax (after credits) above each of two amounts, added together. */
export const ONTARIO_SURTAX = [
  { above: 5_818, rate: 0.2 },
  { above: 7_446, rate: 0.36 },
] as const;

export function ontarioSurtax(ontarioTax: number): number {
  return ONTARIO_SURTAX.reduce((sum, t) => sum + Math.max(0, ontarioTax - t.above) * t.rate, 0);
}

/**
 * Ontario Health Premium steps: from `above`, the premium climbs at `rate` until it reaches `upTo`.
 * The amounts have been fixed in law since 2005 and are not indexed.
 */
const ONTARIO_HEALTH_PREMIUM = [
  { above: 20_000, rate: 0.06, upTo: 300 },
  { above: 36_000, rate: 0.06, upTo: 450 },
  { above: 48_000, rate: 0.25, upTo: 600 },
  { above: 72_000, rate: 0.25, upTo: 750 },
  { above: 200_000, rate: 0.25, upTo: 900 },
] as const;

/** Ontario Health Premium for a year's taxable income, in that year's own dollars. */
export function ontarioHealthPremium(taxableIncome: number): number {
  let premium = 0;
  for (const step of ONTARIO_HEALTH_PREMIUM) {
    if (taxableIncome <= step.above) break;
    premium = Math.min(step.upTo, premium + (taxableIncome - step.above) * step.rate);
  }
  return premium;
}

/**
 * Calculate provincial income tax for all 13 provinces/territories, with
 * Ontario's surtax. The Ontario Health Premium is not indexed, so
 * `calculateTotalTax` adds it.
 */
export function calculateProvincialTax(
  taxableIncome: number,
  province: Province,
  credits?: TaxCreditInput,
): number {
  const brackets = PROVINCIAL_TAX_BRACKETS[province];
  const basicPersonal = PROVINCIAL_BASIC_PERSONAL[province];
  const grossTax = calculateBracketTax(taxableIncome, brackets);
  const lowestRate = brackets[0]?.rate ?? 0.0505;
  const creditAmount =
    basicPersonal +
    seniorCreditAmount(PROVINCIAL_SENIOR_CREDITS[province], taxableIncome, credits) +
    (credits?.payrollCreditAmount ?? 0);
  const tax = Math.max(0, grossTax - creditAmount * lowestRate);
  return province === 'ON' ? tax + ontarioSurtax(tax) : tax;
}

/** Year of the bracket and basic personal amount tables above. */
export const TAX_TABLE_YEAR = GOVERNMENT_FIGURES_YEAR;

/**
 * Calculate combined federal + provincial tax and derived rates.
 *
 * `indexFactor` indexes every bracket edge and basic personal amount by the
 * same factor, the way Canada indexes them to inflation each year. A factor
 * of 1.1 means a year whose thresholds are 10% higher than the tables above.
 * Because brackets and credits scale together, this is the same as taxing
 * `taxableIncome / indexFactor` and scaling the tax back up; rates do not
 * change. The Ontario Health Premium is the exception: it is charged on the
 * income as given.
 *
 * `credits` adds the age amount (65 and over, reduced for income) and the
 * pension income amount, federally and in every province but Quebec, plus
 * the credits for CPP and EI paid at work. Its amounts are in the same
 * dollars as `taxableIncome` and are indexed the same way.
 *
 * `marginalRate` leaves out the Ontario Health Premium, whose short steps
 * would show as a 25-point jump over a few hundred dollars of income.
 */
export function calculateTotalTax(
  taxableIncome: number,
  province: Province,
  indexFactor: number = 1,
  credits?: TaxCreditInput,
): TaxResult {
  const f = Number.isFinite(indexFactor) && indexFactor > 0 ? indexFactor : 1;
  const income = taxableIncome / f;
  const tableCredits: TaxCreditInput | undefined = credits && {
    age: credits.age,
    eligiblePensionIncome: (credits.eligiblePensionIncome ?? 0) / f,
    payrollCreditAmount: (credits.payrollCreditAmount ?? 0) / f,
    employmentAmount: (credits.employmentAmount ?? 0) / f,
  };
  const abatement = province === 'QC' ? 1 - QUEBEC_ABATEMENT_RATE : 1;
  const federalAt = (x: number) => calculateFederalTax(x, undefined, tableCredits) * abatement;
  const provincialAt = (x: number) => calculateProvincialTax(x, province, tableCredits);

  const federalTax = federalAt(income) * f;
  const provincialIncomeTax = provincialAt(income) * f;
  const healthPremium = province === 'ON' ? ontarioHealthPremium(taxableIncome) : 0;
  const provincialTax = provincialIncomeTax + healthPremium;
  const totalTax = federalTax + provincialTax;
  const effectiveRate = taxableIncome > 0 ? totalTax / taxableIncome : 0;

  // Find marginal rate (combined), in table dollars so it is the same rate.
  const delta = 1;
  const marginalRate =
    federalAt(income + delta) + provincialAt(income + delta) - (federalTax + provincialIncomeTax) / f;

  return {
    federalTax: Math.round(federalTax * 100) / 100,
    provincialTax: Math.round(provincialTax * 100) / 100,
    totalTax: Math.round(totalTax * 100) / 100,
    effectiveRate: Math.round(effectiveRate * 10000) / 10000,
    marginalRate: Math.round(marginalRate * 10000) / 10000,
  };
}
