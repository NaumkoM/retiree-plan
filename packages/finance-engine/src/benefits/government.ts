import { CPP_RULES, governmentFigures, OAS_RULES } from '@retiree-plan/shared';

export interface CppBenefitInput {
  startAge: number;
  /** Fraction of max benefit earned (0-1). Default 1.0 (maximum). */
  benefitFraction?: number;
  /**
   * The person's own estimate of their monthly CPP at 65, in today's dollars
   * (from My Service Canada). Used instead of `benefitFraction` when given.
   */
  monthlyAt65?: number;
  /**
   * Carries the published maximum forward from the year it was published for, so the result is in the
   * dollars of a later year. Not applied to `monthlyAt65`, which is already in today's dollars.
   */
  indexFactor?: number;
  /** Year whose published figures to use. Default: today's (see governmentFigures). */
  year?: number;
}

export interface OasBenefitInput {
  startAge: number;
  /** Years of Canadian residency (10-40). Default 40 (full). */
  yearsOfResidency?: number;
  /**
   * Net income for the clawback, in the year's own dollars. It counts the OAS itself, as line
   * 23400 of the tax return does.
   */
  netIncome?: number;
  /** Age this year. From 75 the benefit is 10% higher. Omit for the 65-to-74 amount. */
  age?: number;
  /** Carries the amount and the clawback threshold forward from their year. */
  indexFactor?: number;
  /** Year whose published figures to use. Default: today's (see governmentFigures). */
  year?: number;
}

/**
 * Calculate annual CPP benefit based on start age.
 * Early: reduced by 0.6%/month before 65.
 * Deferred: increased by 0.7%/month after 65.
 */
export function calculateCppBenefit(input: CppBenefitInput): number {
  const { startAge, benefitFraction = 1.0, monthlyAt65, indexFactor = 1, year } = input;
  const annualAt65 =
    monthlyAt65 != null && Number.isFinite(monthlyAt65) && monthlyAt65 >= 0
      ? monthlyAt65 * 12
      : governmentFigures(year).cpp.maxMonthlyBenefitAt65 * 12 * benefitFraction * indexFactor;
  // CPP can start from 60 and gains nothing by waiting past 70.
  const countedStart = Math.min(CPP_RULES.latestStartAge, Math.max(CPP_RULES.earliestStartAge, startAge));
  const monthsFromSixtyFive = (countedStart - 65) * 12;

  let adjustmentFactor: number;
  if (monthsFromSixtyFive < 0) {
    // Early — reduce
    adjustmentFactor = 1 + monthsFromSixtyFive * CPP_RULES.earlyReductionPerMonth;
  } else {
    // Deferred — increase
    adjustmentFactor = 1 + monthsFromSixtyFive * CPP_RULES.deferralIncreasePerMonth;
  }

  return Math.round(annualAt65 * adjustmentFactor * 100) / 100;
}

/**
 * The part of a CPP estimate a person keeps when they stop work before 65.
 *
 * An estimate "at 65" assumes contributions carry on until then. CPP averages earnings from 18
 * to the start of the pension (65 at most) and leaves out the 17% of months with the lowest, so a
 * few years without pay cost nothing and more than that lower the pension in proportion. A pension
 * started early averages over fewer years, which softens the reduction.
 *
 * Earnings are taken as steady from `workStartAge`; years spent raising young children, which CPP
 * also leaves out, are not modelled.
 */
export function cppWorkFactor(
  stopWorkAge: number,
  /** Age the pension starts, or of a death before that: earnings are averaged up to here. */
  averagedUntil: number,
  workStartAge: number = CPP_RULES.assumedWorkStartAge,
): number {
  const first = Math.max(CPP_RULES.contributionStartAge, workStartAge);
  const averageOver = (untilAge: number) =>
    Math.max(1, untilAge - CPP_RULES.contributionStartAge) * (1 - CPP_RULES.dropOutShare);
  const earnedShare = (stop: number, until: number) =>
    Math.min(1, Math.max(0, Math.min(stop, until) - first) / averageOver(until));
  const expected = earnedShare(65, 65);
  return expected > 0 ? Math.min(1, earnedShare(stopWorkAge, Math.min(65, averagedUntil)) / expected) : 1;
}

export interface CppSurvivorInput {
  /** The survivor's age this year. */
  age: number;
  /** The survivor's own CPP this year. */
  ownCpp: number;
  /** What the late spouse's CPP would have been at 65, in this year's dollars. */
  spouseCppAt65: number;
  /** Carries the published figures forward from the year they were published for. */
  indexFactor?: number;
  /** Year whose published figures to use. Default: today's (see governmentFigures). */
  year?: number;
}

/**
 * Annual CPP survivor's pension. A person's own CPP and the survivor's pension together can't
 * pass the most one retirement pension pays, so someone near the maximum gets little or none.
 * Service Canada's exact combined formula is not reproduced; the cap stands in for it.
 */
export function calculateCppSurvivorPension(input: CppSurvivorInput): number {
  const { age, ownCpp, spouseCppAt65, indexFactor = 1, year } = input;
  if (spouseCppAt65 <= 0) return 0;
  const full = age >= 65
    ? spouseCppAt65 * CPP_RULES.survivorShareFrom65
    : spouseCppAt65 * CPP_RULES.survivorShareUnder65
      + governmentFigures(year).cpp.survivorFlatMonthlyUnder65 * 12 * indexFactor;
  if (ownCpp <= 0) return full;
  return Math.min(full, Math.max(0, governmentFigures(year).cpp.maxMonthlyBenefitAt65 * 12 * indexFactor - ownCpp));
}

/**
 * Calculate annual OAS benefit based on start age, residency, and income.
 * Includes clawback (recovery tax) calculation.
 */
export function calculateOasBenefit(input: OasBenefitInput): number {
  return prepareOasBenefit(input)(input.netIncome ?? 0);
}

/** `calculateOasBenefit` for one person in one year, whose net income is still open. */
export function prepareOasBenefit(input: Omit<OasBenefitInput, 'netIncome'>): (netIncome: number) => number {
  const { startAge, yearsOfResidency = 40, age, indexFactor = 1, year } = input;
  const { oas } = governmentFigures(year);

  // Residency proration
  const residencyFraction = Math.min(
    1,
    Math.max(0, yearsOfResidency) / OAS_RULES.yearsForFullOAS,
  );

  if (yearsOfResidency < OAS_RULES.minimumYearsForOAS) return () => 0;

  // Deferral adjustment
  const monthsDeferred = Math.max(0, (Math.min(startAge, OAS_RULES.latestStartAge) - 65) * 12);
  const deferralFactor = 1 + monthsDeferred * OAS_RULES.deferralIncreasePerMonth;

  const ageFactor = age != null && age >= 75 ? 1 + OAS_RULES.increaseAt75 : 1;

  const annualBenefit =
    oas.maxMonthlyBenefit * 12 * residencyFraction * deferralFactor * ageFactor * indexFactor;

  const clawbackThreshold = oas.clawbackThreshold * indexFactor;

  return (netIncome) => {
    const clawbackAmount = Math.max(0, netIncome - clawbackThreshold) * OAS_RULES.clawbackRate;
    return Math.round(Math.max(0, annualBenefit - clawbackAmount) * 100) / 100;
  };
}
