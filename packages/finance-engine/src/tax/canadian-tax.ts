import { governmentFigures, type Province, type TaxBracket } from '@retiree-plan/shared';
import { provincialFigures, type SeniorCreditTable } from './provincial-figures.js';

export type { TaxBracket };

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

/** The age amount falls by 15% of net income above the threshold, everywhere. */
export const AGE_AMOUNT_REDUCTION_RATE = 0.15;

/** Federal pension income amount: the most eligible pension income it covers. Not indexed. */
const FEDERAL_PENSION_AMOUNT = 2_000;

/** Federal age and pension income amounts for a year, today's by default. */
export function federalSeniorCredits(year?: number): SeniorCreditTable {
  const { federalAgeAmount, federalAgeThreshold } = governmentFigures(year);
  return { ageAmount: federalAgeAmount, ageThreshold: federalAgeThreshold, pensionAmount: FEDERAL_PENSION_AMOUNT };
}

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
export function federalBasicPersonalAmount(netIncome: number, year?: number): number {
  const {
    federalTaxBrackets: brackets,
    federalBasicPersonalAmount: full,
    federalBasicPersonalAmountTop: top,
  } = governmentFigures(year);
  const { min, max } = brackets[brackets.length - 2];
  const intoRange = Math.min(1, Math.max(0, (netIncome - min) / (max - min)));
  return full - intoRange * (full - top);
}

/**
 * Calculate federal income tax for a given taxable income, before Quebec's
 * abatement. Credits are worth the lowest bracket's rate. `year` picks the
 * published figures, today's by default.
 */
export function calculateFederalTax(
  taxableIncome: number,
  basicPersonalAmount?: number,
  credits?: TaxCreditInput,
  year?: number,
): number {
  const { federalTaxBrackets } = governmentFigures(year);
  const grossTax = calculateBracketTax(taxableIncome, federalTaxBrackets);
  const creditAmount =
    (basicPersonalAmount ?? federalBasicPersonalAmount(taxableIncome, year)) +
    seniorCreditAmount(federalSeniorCredits(year), taxableIncome, credits) +
    (credits?.payrollCreditAmount ?? 0) +
    (credits?.employmentAmount ?? 0);
  return Math.max(0, grossTax - creditAmount * federalTaxBrackets[0].rate);
}

/** Quebec residents pay this much less federal tax, because Quebec runs some federal programs. */
export const QUEBEC_ABATEMENT_RATE = 0.165;

/** Ontario surtax on Ontario tax after credits, with the steps of a year (today's by default). */
export function ontarioSurtax(ontarioTax: number, year?: number): number {
  return provincialFigures(year).ontarioSurtax.reduce((sum, t) => sum + Math.max(0, ontarioTax - t.above) * t.rate, 0);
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
 * `calculateTotalTax` adds it. `year` picks the published figures, today's
 * by default.
 */
export function calculateProvincialTax(
  taxableIncome: number,
  province: Province,
  credits?: TaxCreditInput,
  year?: number,
): number {
  const { brackets: provincialBrackets, basicPersonalAmounts, seniorCredits } = provincialFigures(year);
  const brackets = provincialBrackets[province];
  const basicPersonal = basicPersonalAmounts[province];
  const grossTax = calculateBracketTax(taxableIncome, brackets);
  const lowestRate = brackets[0]?.rate ?? 0.0505;
  const creditAmount =
    basicPersonal +
    seniorCreditAmount(seniorCredits[province], taxableIncome, credits) +
    (credits?.payrollCreditAmount ?? 0);
  const tax = Math.max(0, grossTax - creditAmount * lowestRate);
  return province === 'ON' ? tax + ontarioSurtax(tax, year) : tax;
}

/** `credits` in the dollars of the published tables. */
function inTableDollars(credits: TaxCreditInput | undefined, f: number): TaxCreditInput | undefined {
  return credits && {
    age: credits.age,
    eligiblePensionIncome: (credits.eligiblePensionIncome ?? 0) / f,
    payrollCreditAmount: (credits.payrollCreditAmount ?? 0) / f,
    employmentAmount: (credits.employmentAmount ?? 0) / f,
  };
}

const validIndexFactor = (indexFactor: number) => (Number.isFinite(indexFactor) && indexFactor > 0 ? indexFactor : 1);

/** Federal tax on table dollars, after Quebec's abatement. */
const federalTaxIn = (province: Province, income: number, credits: TaxCreditInput | undefined, year?: number) =>
  calculateFederalTax(income, undefined, credits, year) * (province === 'QC' ? 1 - QUEBEC_ABATEMENT_RATE : 1);

function unroundedTax(
  taxableIncome: number, province: Province, f: number, tableCredits: TaxCreditInput | undefined, year?: number,
) {
  const income = taxableIncome / f;
  const federalTax = federalTaxIn(province, income, tableCredits, year) * f;
  const provincialIncomeTax = calculateProvincialTax(income, province, tableCredits, year) * f;
  const provincialTax = provincialIncomeTax + (province === 'ON' ? ontarioHealthPremium(taxableIncome) : 0);
  return { federalTax, provincialIncomeTax, provincialTax, totalTax: federalTax + provincialTax };
}

const toCents = (n: number) => Math.round(n * 100) / 100;

/**
 * The tax amounts of `calculateTotalTax`, without its rates. The marginal rate costs a second tax
 * calculation, so use this where only the amounts are needed, as a simulation does.
 */
export function calculateTaxOwed(
  taxableIncome: number,
  province: Province,
  indexFactor: number = 1,
  credits?: TaxCreditInput,
  year?: number,
): Pick<TaxResult, 'federalTax' | 'provincialTax' | 'totalTax'> {
  const f = validIndexFactor(indexFactor);
  const tax = unroundedTax(taxableIncome, province, f, inTableDollars(credits, f), year);
  return { federalTax: toCents(tax.federalTax), provincialTax: toCents(tax.provincialTax), totalTax: toCents(tax.totalTax) };
}

/**
 * Calculate combined federal + provincial tax and derived rates.
 *
 * `indexFactor` indexes every bracket edge and basic personal amount by the
 * same factor, the way Canada indexes them to inflation each year. A factor
 * of 1.1 means a year whose thresholds are 10% higher than the published tables.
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
 *
 * `year` picks the published figures that `indexFactor` starts from, today's
 * by default (see governmentFigures).
 */
export function calculateTotalTax(
  taxableIncome: number,
  province: Province,
  indexFactor: number = 1,
  credits?: TaxCreditInput,
  year?: number,
): TaxResult {
  const f = validIndexFactor(indexFactor);
  const tableCredits = inTableDollars(credits, f);
  const { federalTax, provincialIncomeTax, provincialTax, totalTax } =
    unroundedTax(taxableIncome, province, f, tableCredits, year);
  const effectiveRate = taxableIncome > 0 ? totalTax / taxableIncome : 0;

  // Find marginal rate (combined), in table dollars so it is the same rate.
  const oneMore = taxableIncome / f + 1;
  const marginalRate =
    federalTaxIn(province, oneMore, tableCredits, year) + calculateProvincialTax(oneMore, province, tableCredits, year)
    - (federalTax + provincialIncomeTax) / f;

  return {
    federalTax: toCents(federalTax),
    provincialTax: toCents(provincialTax),
    totalTax: toCents(totalTax),
    effectiveRate: Math.round(effectiveRate * 10000) / 10000,
    marginalRate: Math.round(marginalRate * 10000) / 10000,
  };
}
