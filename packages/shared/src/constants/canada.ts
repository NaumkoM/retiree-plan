/** Canadian provinces and territories (2-letter codes) */
export const PROVINCES = [
  'AB',
  'BC',
  'MB',
  'NB',
  'NL',
  'NS',
  'NT',
  'NU',
  'ON',
  'PE',
  'QC',
  'SK',
  'YT',
] as const;

export type Province = (typeof PROVINCES)[number];

/** Province display names */
export const PROVINCE_NAMES: Record<Province, string> = {
  AB: 'Alberta',
  BC: 'British Columbia',
  MB: 'Manitoba',
  NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador',
  NS: 'Nova Scotia',
  NT: 'Northwest Territories',
  NU: 'Nunavut',
  ON: 'Ontario',
  PE: 'Prince Edward Island',
  QC: 'Quebec',
  SK: 'Saskatchewan',
  YT: 'Yukon',
};

/**
 * Year of the tax and benefit figures in this file and in the engine's tax tables. A projection
 * that starts later carries them forward with the plan's inflation. To update: replace every
 * figure below and in `finance-engine/src/tax/canadian-tax.ts`, then this year (ADR 0008).
 */
export const GOVERNMENT_FIGURES_YEAR = 2026;

/** Federal tax brackets */
export const FEDERAL_TAX_BRACKETS = [
  { min: 0, max: 58_523, rate: 0.14 },
  { min: 58_523, max: 117_045, rate: 0.205 },
  { min: 117_045, max: 181_440, rate: 0.26 },
  { min: 181_440, max: 258_482, rate: 0.29 },
  { min: 258_482, max: Infinity, rate: 0.33 },
] as const;

/** Basic personal amount (federal) */
export const FEDERAL_BASIC_PERSONAL_AMOUNT = 16_452;

/**
 * Basic personal amount for income in the top federal bracket. It falls from the full amount to
 * this one across the second-highest bracket.
 */
export const FEDERAL_BASIC_PERSONAL_AMOUNT_TOP = 14_829;

/** CPP benefit and contribution figures. The basic exemption is not indexed. */
export const CPP_FIGURES = {
  maxPensionableEarnings: 74_600,
  /** Second earnings ceiling, for CPP2. */
  secondMaxPensionableEarnings: 85_000,
  basicExemption: 3_500,
  employeeRate: 0.0595,
  /** Part of `employeeRate` that is the CPP enhancement: a deduction, not a credit. */
  enhancedEmployeeRate: 0.01,
  /** CPP2 rate on earnings between the two ceilings: a deduction. */
  secondEmployeeRate: 0.04,
  maxMonthlyBenefitAt65: 1_507.65,
  earlyReductionPerMonth: 0.006,
  deferralIncreasePerMonth: 0.007,
  earliestStartAge: 60,
  latestStartAge: 70,
  /** Contributions count from 18; the 17% of months with the lowest earnings are left out. */
  contributionStartAge: 18,
  dropOutShare: 0.17,
  /** When a person is taken to have started full contributions, if the plan doesn't say. */
  assumedWorkStartAge: 22,
  /** Survivor's pension: flat monthly part under 65, and the share of the late spouse's pension. */
  survivorFlatMonthlyUnder65: 238.17,
  survivorShareUnder65: 0.375,
  survivorShareFrom65: 0.6,
} as const;

/** Employment Insurance premiums (outside Quebec) */
export const EI_FIGURES = {
  maxInsurableEarnings: 68_900,
  employeeRate: 0.0163,
} as const;

/** Canada employment amount: a federal credit for people with employment income. */
export const CANADA_EMPLOYMENT_AMOUNT = 1_501;

/** OAS figures. The monthly amount is October to December 2026, ages 65 to 74. */
export const OAS_FIGURES = {
  maxMonthlyBenefit: 762.5,
  /** Permanent increase from the month after turning 75. */
  increaseAt75: 0.1,
  clawbackThreshold: 95_323,
  clawbackRate: 0.15,
  deferralIncreasePerMonth: 0.006,
  yearsForFullOAS: 40,
  minimumYearsForOAS: 10,
  latestStartAge: 70,
} as const;

/** RRSP figures */
export const RRSP_FIGURES = {
  contributionRateOfEarnedIncome: 0.18,
  maxContribution: 33_810,
  overContributionBuffer: 2_000,
  conversionDeadlineAge: 71,
} as const;

/** TFSA cumulative limits by year (since 2009) */
export const TFSA_ANNUAL_LIMITS: Record<number, number> = {
  2009: 5_000,
  2010: 5_000,
  2011: 5_000,
  2012: 5_000,
  2013: 5_500,
  2014: 5_500,
  2015: 10_000,
  2016: 5_500,
  2017: 5_500,
  2018: 5_500,
  2019: 6_000,
  2020: 6_000,
  2021: 6_000,
  2022: 6_000,
  2023: 6_500,
  2024: 7_000,
  2025: 7_000,
  2026: 7_000,
  2027: 7_500,
};

/** RRIF minimum withdrawal percentages by age, from 71. Under 71 the minimum is 1 / (90 - age). */
export const RRIF_MINIMUM_WITHDRAWAL: Record<number, number> = {
  71: 0.0528,
  72: 0.054,
  73: 0.0553,
  74: 0.0567,
  75: 0.0582,
  76: 0.0598,
  77: 0.0617,
  78: 0.0636,
  79: 0.0658,
  80: 0.0682,
  81: 0.0708,
  82: 0.0738,
  83: 0.0771,
  84: 0.0808,
  85: 0.0851,
  86: 0.0899,
  87: 0.0955,
  88: 0.1021,
  89: 0.1099,
  90: 0.1192,
  91: 0.1306,
  92: 0.1449,
  93: 0.1634,
  94: 0.1879,
  95: 0.2,
};

/** Default simulation parameters */
export const DEFAULT_INFLATION_RATE = 0.02;
export const DEFAULT_REAL_RETURN_RATE = 0.04;
export const DEFAULT_MONTE_CARLO_TRIALS = 1_000;

/** Capital market assumptions - updated annually */
export const CAPITAL_MARKET_ASSUMPTIONS = {
  equityExpectedReturn: 0.07,
  fixedIncomeExpectedReturn: 0.035,
  alternativesExpectedReturn: 0.055,
  cashExpectedReturn: 0.025,
  inflationExpectation: 0.02,
  lastUpdated: '2026-01-01',
} as const;

/**
 * LIF (Life Income Fund) maximum annual withdrawal rates by age.
 * Federally-prescribed maximum percentages of the LIF balance per year.
 * Source: OSFI / federal Pension Benefits Standards Regulations.
 */
export const LIF_MAXIMUM_WITHDRAWAL: Record<number, number> = {
  55: 0.0640, 56: 0.0648, 57: 0.0657, 58: 0.0666, 59: 0.0676, 60: 0.0687,
  61: 0.0698, 62: 0.0710, 63: 0.0723, 64: 0.0738, 65: 0.0753, 66: 0.0770,
  67: 0.0789, 68: 0.0811, 69: 0.0835, 70: 0.0862, 71: 0.0892, 72: 0.0926,
  73: 0.0965, 74: 0.1009, 75: 0.1059, 76: 0.1116, 77: 0.1183, 78: 0.1261,
  79: 0.1352, 80: 0.1460, 81: 0.1588, 82: 0.1740, 83: 0.1921, 84: 0.2138,
  85: 0.2000,
};

/**
 * Minimum age to unlock LIRA funds / convert to LIF.
 * Federal default is 55. AB allows 50.
 */
export const LIRA_MINIMUM_UNLOCK_AGE = 55;

/** Share of a capital gain that is taxable income. */
export const CAPITAL_GAINS_INCLUSION_RATE = 0.5;
