/** One bracket of a tax table: `rate` applies to income between `min` and `max`. */
export interface TaxBracket {
  min: number;
  max: number;
  rate: number;
}

/** Brackets from the income each one starts at and its rate. The last has no upper end. */
export function taxBrackets(...steps: readonly (readonly [min: number, rate: number])[]): TaxBracket[] {
  return steps.map(([min, rate], i) => ({ min, max: steps[i + 1]?.[0] ?? Infinity, rate }));
}

/** Every federal figure that changes from year to year, as published for one tax year. */
export interface GovernmentFigures {
  year: number;
  federalTaxBrackets: readonly TaxBracket[];
  /** Basic personal amount (federal). */
  federalBasicPersonalAmount: number;
  /**
   * Basic personal amount for income in the top federal bracket. It falls from the full amount to
   * this one across the second-highest bracket.
   */
  federalBasicPersonalAmountTop: number;
  /** Federal age amount before it is reduced for income, and the net income it is reduced above. */
  federalAgeAmount: number;
  federalAgeThreshold: number;
  /** Canada employment amount: a federal credit for people with employment income. */
  canadaEmploymentAmount: number;
  cpp: {
    maxPensionableEarnings: number;
    /** Second earnings ceiling, for CPP2. */
    secondMaxPensionableEarnings: number;
    /** Base rate plus the enhancement (`CPP_RULES.enhancedEmployeeRate`). */
    employeeRate: number;
    maxMonthlyBenefitAt65: number;
    /** Survivor's pension: flat monthly part under 65. */
    survivorFlatMonthlyUnder65: number;
    /**
     * Year the two benefit amounts above were published for. Service Canada posts them later than
     * the tax figures, so a new year starts with the old ones and a projection carries them
     * forward with the plan's inflation.
     */
    benefitAmountsYear: number;
  };
  /** Employment Insurance premiums (outside Quebec). */
  ei: { maxInsurableEarnings: number; employeeRate: number };
  oas: {
    /** Latest published monthly amount, ages 65 to 74. It is set every quarter. */
    maxMonthlyBenefit: number;
    /** The quarter that amount is for. */
    amountPeriod: string;
    clawbackThreshold: number;
  };
  rrspMaxContribution: number;
}

/**
 * Published figures by year, oldest first. Sources for 2027, checked December 22, 2026:
 * - CRA, "Indexation adjustment for personal income tax and benefit amounts" (December 14, 2026)
 * - CRA, T4127 Payroll Deductions Formulas, 124th edition, effective January 1, 2027: CPP and EI
 * - CRA, "MP, DB, RRSP, DPSP, ALDA, TFSA limits, YMPE and the YAMPE" (December 1, 2026)
 * - Service Canada, CPP and OAS payment amounts: 2027 dollar amounts were not posted yet
 *
 * To add a year, add an entry here and to `PROVINCIAL_FIGURES` in the finance engine, and never
 * change a past year (ADR 0016).
 */
const FIGURES_BY_YEAR: readonly GovernmentFigures[] = [
  {
    year: 2026,
    federalTaxBrackets: taxBrackets([0, 0.14], [58_523, 0.205], [117_045, 0.26], [181_440, 0.29], [258_482, 0.33]),
    federalBasicPersonalAmount: 16_452,
    federalBasicPersonalAmountTop: 14_829,
    federalAgeAmount: 9_208,
    federalAgeThreshold: 46_432,
    canadaEmploymentAmount: 1_501,
    cpp: {
      maxPensionableEarnings: 74_600,
      secondMaxPensionableEarnings: 85_000,
      employeeRate: 0.0595,
      maxMonthlyBenefitAt65: 1_507.65,
      survivorFlatMonthlyUnder65: 238.17,
      benefitAmountsYear: 2026,
    },
    ei: { maxInsurableEarnings: 68_900, employeeRate: 0.0163 },
    oas: { maxMonthlyBenefit: 762.5, amountPeriod: 'October to December 2026', clawbackThreshold: 95_323 },
    rrspMaxContribution: 33_810,
  },
  {
    year: 2027,
    federalTaxBrackets: taxBrackets([0, 0.14], [60_044, 0.205], [120_088, 0.26], [186_157, 0.29], [265_203, 0.33]),
    federalBasicPersonalAmount: 16_879,
    federalBasicPersonalAmountTop: 15_214,
    federalAgeAmount: 9_448,
    federalAgeThreshold: 47_639,
    canadaEmploymentAmount: 1_540,
    cpp: {
      maxPensionableEarnings: 76_700,
      secondMaxPensionableEarnings: 87_400,
      // The base rate fell from 4.95% to 4.75% on January 1, 2027.
      employeeRate: 0.0575,
      // Not published for 2027 yet: these are the 2026 amounts.
      maxMonthlyBenefitAt65: 1_507.65,
      survivorFlatMonthlyUnder65: 238.17,
      benefitAmountsYear: 2026,
    },
    ei: { maxInsurableEarnings: 70_800, employeeRate: 0.0164 },
    // January to March 2027 is announced as a 0.4% rise, but the dollar amount is not posted yet.
    oas: { maxMonthlyBenefit: 762.5, amountPeriod: 'October to December 2026', clawbackThreshold: 97_801 },
    rrspMaxContribution: 35_390,
  },
];

/** The entry for a year, or the nearest one when that year is not in the list (oldest first). */
export function figuresForYear<T extends { year: number }>(entries: readonly T[], year: number): T {
  // A plain loop: a simulation looks figures up millions of times.
  for (let i = entries.length - 1; i > 0; i--) if (entries[i].year <= year) return entries[i];
  return entries[0];
}

/**
 * The published figures to use in a year, today's by default: that year's own, or the latest
 * before it, which a projection then carries forward with the plan's inflation. A new year's
 * figures therefore take over by themselves on January 1.
 */
export function governmentFigures(year: number = new Date().getFullYear()): GovernmentFigures {
  return figuresForYear(FIGURES_BY_YEAR, year);
}
