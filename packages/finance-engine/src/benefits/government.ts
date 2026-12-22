import { CPP_FIGURES, OAS_FIGURES } from '@retiree-plan/shared';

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
   * Carries the published maximum forward from GOVERNMENT_FIGURES_YEAR, so the result is in the
   * dollars of a later year. Not applied to `monthlyAt65`, which is already in today's dollars.
   */
  indexFactor?: number;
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
  /** Carries the amount and the clawback threshold forward from GOVERNMENT_FIGURES_YEAR. */
  indexFactor?: number;
}

/**
 * Calculate annual CPP benefit based on start age.
 * Early: reduced by 0.6%/month before 65.
 * Deferred: increased by 0.7%/month after 65.
 */
export function calculateCppBenefit(input: CppBenefitInput): number {
  const { startAge, benefitFraction = 1.0, monthlyAt65, indexFactor = 1 } = input;
  const annualAt65 =
    monthlyAt65 != null && Number.isFinite(monthlyAt65) && monthlyAt65 >= 0
      ? monthlyAt65 * 12
      : CPP_FIGURES.maxMonthlyBenefitAt65 * 12 * benefitFraction * indexFactor;
  // CPP can start from 60 and gains nothing by waiting past 70.
  const countedStart = Math.min(CPP_FIGURES.latestStartAge, Math.max(CPP_FIGURES.earliestStartAge, startAge));
  const monthsFromSixtyFive = (countedStart - 65) * 12;

  let adjustmentFactor: number;
  if (monthsFromSixtyFive < 0) {
    // Early — reduce
    adjustmentFactor = 1 + monthsFromSixtyFive * CPP_FIGURES.earlyReductionPerMonth;
  } else {
    // Deferred — increase
    adjustmentFactor = 1 + monthsFromSixtyFive * CPP_FIGURES.deferralIncreasePerMonth;
  }

  return Math.round(annualAt65 * adjustmentFactor * 100) / 100;
}

/**
 * Calculate annual OAS benefit based on start age, residency, and income.
 * Includes clawback (recovery tax) calculation.
 */
export function calculateOasBenefit(input: OasBenefitInput): number {
  const { startAge, yearsOfResidency = 40, netIncome = 0, age, indexFactor = 1 } = input;

  // Residency proration
  const residencyFraction = Math.min(
    1,
    Math.max(0, yearsOfResidency) / OAS_FIGURES.yearsForFullOAS,
  );

  if (yearsOfResidency < OAS_FIGURES.minimumYearsForOAS) return 0;

  // Deferral adjustment
  const monthsDeferred = Math.max(0, (Math.min(startAge, OAS_FIGURES.latestStartAge) - 65) * 12);
  const deferralFactor = 1 + monthsDeferred * OAS_FIGURES.deferralIncreasePerMonth;

  const ageFactor = age != null && age >= 75 ? 1 + OAS_FIGURES.increaseAt75 : 1;

  const annualBenefit =
    OAS_FIGURES.maxMonthlyBenefit * 12 * residencyFraction * deferralFactor * ageFactor * indexFactor;

  // Clawback
  const clawbackAmount =
    Math.max(0, netIncome - OAS_FIGURES.clawbackThreshold * indexFactor) * OAS_FIGURES.clawbackRate;

  return Math.round(Math.max(0, annualBenefit - clawbackAmount) * 100) / 100;
}
