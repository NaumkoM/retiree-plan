import { figuresForYear, taxBrackets, type Province, type TaxBracket } from '@retiree-plan/shared';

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

/** Every provincial and territorial figure that changes from year to year, for one tax year. */
export interface ProvincialFigures {
  year: number;
  brackets: Record<Province, readonly TaxBracket[]>;
  basicPersonalAmounts: Record<Province, number>;
  /**
   * Age and pension income amounts. Quebec has its own system (a combined
   * age, living-alone and retirement income amount based on family income)
   * and is left out. Nova Scotia's extra age amount for low incomes is left
   * out; Saskatchewan's senior supplement, which is not reduced for income,
   * is included.
   */
  seniorCredits: Record<Province, SeniorCreditTable | null>;
  /** Ontario surtax: a share of Ontario tax (after credits) above each of two amounts, added together. */
  ontarioSurtax: readonly { above: number; rate: number }[];
}

/**
 * Published figures by year, oldest first. Sources for 2027, checked December 22, 2026:
 * - CRA, T4127 Payroll Deductions Formulas, 124th edition, effective January 1, 2027, tables 8.1
 *   and 8.2: brackets, basic amounts and Ontario's surtax
 * - CRA, 2027 forms TD1AB to TD1YT: age and pension income amounts
 * - Finances Québec, "Parameters of the Personal Income Tax System for 2027", table 3: Quebec
 *
 * To add a year, add an entry here and to `government-figures.ts` in the shared package, and never
 * change a past year (ADR 0016).
 */
const FIGURES_BY_YEAR: readonly ProvincialFigures[] = [
  {
    year: 2026,
    brackets: {
      ON: taxBrackets([0, 0.0505], [53_891, 0.0915], [107_785, 0.1116], [150_000, 0.1216], [220_000, 0.1316]),
      BC: taxBrackets(
        [0, 0.056], [50_363, 0.077], [100_728, 0.105], [115_648, 0.1229],
        [140_430, 0.147], [190_405, 0.168], [265_545, 0.205],
      ),
      AB: taxBrackets(
        [0, 0.08], [61_200, 0.1], [154_259, 0.12],
        [185_111, 0.13], [246_813, 0.14], [370_220, 0.15],
      ),
      QC: taxBrackets([0, 0.14], [54_345, 0.19], [108_680, 0.24], [132_245, 0.2575]),
      MB: taxBrackets([0, 0.108], [47_000, 0.1275], [100_000, 0.174]),
      SK: taxBrackets([0, 0.105], [54_532, 0.125], [155_805, 0.145]),
      NB: taxBrackets([0, 0.094], [52_333, 0.14], [104_666, 0.16], [193_861, 0.195]),
      NS: taxBrackets([0, 0.0879], [30_995, 0.1495], [61_991, 0.1667], [97_417, 0.175], [157_124, 0.21]),
      NL: taxBrackets(
        [0, 0.087], [44_678, 0.145], [89_354, 0.158], [159_528, 0.178],
        [223_340, 0.198], [285_319, 0.208], [570_638, 0.213], [1_141_275, 0.218],
      ),
      PE: taxBrackets(
        [0, 0.095], [33_928, 0.1347], [65_820, 0.166],
        [106_890, 0.1762], [142_520, 0.19], [200_000, 0.2],
      ),
      NT: taxBrackets([0, 0.059], [53_003, 0.086], [106_009, 0.122], [172_346, 0.1405]),
      NU: taxBrackets([0, 0.04], [55_801, 0.07], [111_602, 0.09], [181_439, 0.115]),
      YT: taxBrackets([0, 0.064], [58_523, 0.09], [117_045, 0.109], [181_440, 0.128], [500_000, 0.15]),
    },
    basicPersonalAmounts: {
      ON: 12_989, BC: 13_216, AB: 22_769, QC: 18_952, MB: 15_780, SK: 20_381, NB: 13_664,
      NS: 11_932, NL: 13_094, PE: 15_000, NT: 18_198, NU: 19_659, YT: 16_452,
    },
    seniorCredits: {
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
    },
    ontarioSurtax: [
      { above: 5_818, rate: 0.2 },
      { above: 7_446, rate: 0.36 },
    ],
  },
  {
    year: 2027,
    brackets: {
      ON: taxBrackets([0, 0.0505], [55_023, 0.0915], [110_049, 0.1116], [150_000, 0.1216], [220_000, 0.1316]),
      BC: taxBrackets(
        [0, 0.056], [50_363, 0.077], [100_728, 0.105], [115_648, 0.1229],
        [140_430, 0.147], [190_405, 0.168], [265_545, 0.205],
      ),
      AB: taxBrackets(
        [0, 0.08], [62_424, 0.1], [157_344, 0.12],
        [188_813, 0.13], [251_750, 0.14], [377_625, 0.15],
      ),
      QC: taxBrackets([0, 0.14], [56_055, 0.19], [112_105, 0.24], [136_410, 0.2575]),
      MB: taxBrackets([0, 0.108], [47_000, 0.1275], [100_000, 0.174]),
      SK: taxBrackets([0, 0.105], [55_950, 0.125], [159_856, 0.145]),
      NB: taxBrackets([0, 0.094], [53_693, 0.14], [107_388, 0.16], [198_902, 0.195]),
      NS: taxBrackets([0, 0.0879], [32_080, 0.1495], [64_160, 0.1667], [100_827, 0.175], [162_624, 0.21]),
      NL: taxBrackets(
        [0, 0.087], [46_152, 0.145], [92_303, 0.158], [164_792, 0.178],
        [230_710, 0.198], [294_734, 0.208], [589_469, 0.213], [1_178_938, 0.218],
      ),
      PE: taxBrackets(
        [0, 0.095], [33_928, 0.1347], [65_820, 0.166],
        [106_890, 0.1762], [142_520, 0.19], [200_000, 0.2],
      ),
      NT: taxBrackets([0, 0.059], [54_381, 0.086], [108_765, 0.122], [176_827, 0.1405]),
      NU: taxBrackets([0, 0.04], [57_252, 0.07], [114_503, 0.09], [186_156, 0.115]),
      YT: taxBrackets([0, 0.064], [60_044, 0.09], [120_088, 0.109], [186_157, 0.128], [500_000, 0.15]),
    },
    basicPersonalAmounts: {
      ON: 13_261, BC: 13_216, AB: 23_225, QC: 19_549, MB: 15_780, SK: 21_411, NB: 14_019,
      NS: 12_350, NL: 15_495, PE: 15_000, NT: 18_672, NU: 20_170, YT: 16_879,
    },
    seniorCredits: {
      AB: { ageAmount: 6_472, ageThreshold: 48_179, pensionAmount: 1_788 },
      BC: { ageAmount: 5_927, ageThreshold: 44_119, pensionAmount: 1_000 },
      MB: { ageAmount: 3_728, ageThreshold: 27_749, pensionAmount: 1_000 },
      NB: { ageAmount: 6_318, ageThreshold: 47_035, pensionAmount: 1_000 },
      NL: { ageAmount: 7_378, ageThreshold: 40_429, pensionAmount: 1_000 },
      NS: { ageAmount: 6_030, ageThreshold: 30_828, pensionAmount: 1_173 },
      NT: { ageAmount: 9_133, ageThreshold: 47_639, pensionAmount: 1_000 },
      NU: { ageAmount: 12_876, ageThreshold: 47_639, pensionAmount: 2_000 },
      ON: { ageAmount: 6_475, ageThreshold: 48_202, pensionAmount: 1_834 },
      PE: { ageAmount: 6_510, ageThreshold: 36_600, pensionAmount: 1_000 },
      QC: null,
      SK: { ageAmount: 6_054, ageThreshold: 45_069, pensionAmount: 1_000, ageSupplement: 3_136 },
      YT: { ageAmount: 9_448, ageThreshold: 47_639, pensionAmount: 2_000 },
    },
    ontarioSurtax: [
      { above: 5_940, rate: 0.2 },
      { above: 7_603, rate: 0.36 },
    ],
  },
];

/** The provincial figures to use in a year, today's by default (see governmentFigures). */
export function provincialFigures(year: number = new Date().getFullYear()): ProvincialFigures {
  return figuresForYear(FIGURES_BY_YEAR, year);
}
