import { governmentFigures, RRSP_RULES, TFSA_ANNUAL_LIMITS } from '@retiree-plan/shared';

const TFSA_START_YEAR = 2009;
const TFSA_LIMIT_YEARS = Object.keys(TFSA_ANNUAL_LIMITS)
  .map((year) => Number(year))
  .sort((a, b) => a - b);
const LAST_KNOWN_TFSA_YEAR = TFSA_LIMIT_YEARS[TFSA_LIMIT_YEARS.length - 1] ?? TFSA_START_YEAR;
const LAST_KNOWN_TFSA_LIMIT = TFSA_ANNUAL_LIMITS[LAST_KNOWN_TFSA_YEAR] ?? 0;

export interface ContributionRoomInput {
  /** User-entered current RRSP contribution room (from CRA NOA) */
  currentRrspRoom: number;
  /** User-entered current TFSA contribution room */
  currentTfsaRoom: number;
  /** Prior-year earned income (for computing new RRSP room) */
  priorYearIncome: number;
  /** Current age of the member */
  currentAge: number;
  /** Planned retirement age */
  retirementAge: number;
  /** ISO date string for date of birth */
  dateOfBirth: string;
  /** Annual RRSP contribution the user plans to make */
  annualRrspContribution: number;
  /** Annual TFSA contribution the user plans to make */
  annualTfsaContribution: number;
}

export interface ContributionRoomResult {
  rrsp: {
    currentRoom: number;
    annualNewRoom: number;
    projectedRoomAtRetirement: number;
    overContribution: boolean;
  };
  tfsa: {
    currentRoom: number;
    totalCumulativeRoom: number;
    annualLimit: number;
    projectedRoomAtRetirement: number;
    overContribution: boolean;
  };
}

function parseYearTurned18(dateOfBirth: string): number {
  if (!dateOfBirth) {
    throw new Error('Date of birth is required for contribution room calculation');
  }

  const birthDate = new Date(dateOfBirth);
  if (Number.isNaN(birthDate.getTime())) {
    throw new Error(`Invalid dateOfBirth: ${dateOfBirth}`);
  }

  return birthDate.getUTCFullYear() + 18;
}

/**
 * TFSA dollar limit for a year. Past the last announced year it stays at the latest limit, or,
 * given an inflation rate, grows with it and is rounded to the nearest $500 as the law does.
 */
export function resolveTfsaAnnualLimit(year: number, inflationRate = 0): number {
  const announced = TFSA_ANNUAL_LIMITS[year];
  if (announced != null) return announced;
  const grown = LAST_KNOWN_TFSA_LIMIT * Math.pow(1 + inflationRate, Math.max(0, year - LAST_KNOWN_TFSA_YEAR));
  return Math.round(grown / 500) * 500;
}

function calculateTfsaCumulativeRoom(yearTurned18: number, currentYear: number): number {
  const startYear = Math.max(TFSA_START_YEAR, yearTurned18);
  let total = 0;

  for (let year = startYear; year <= currentYear; year += 1) {
    total += resolveTfsaAnnualLimit(year);
  }

  return total;
}

export function calculateContributionRoom(input: ContributionRoomInput): ContributionRoomResult {
  const currentYear = new Date().getFullYear();
  const annualNewRrspRoom = Math.min(
    input.priorYearIncome * RRSP_RULES.contributionRateOfEarnedIncome,
    governmentFigures(currentYear).rrspMaxContribution,
  );

  let projectedRrspRoomAtRetirement = input.currentRrspRoom;
  for (let age = input.currentAge; age < input.retirementAge; age += 1) {
    const generatedRoom = age <= RRSP_RULES.conversionDeadlineAge ? annualNewRrspRoom : 0;
    projectedRrspRoomAtRetirement += generatedRoom - input.annualRrspContribution;
  }

  const yearTurned18 = parseYearTurned18(input.dateOfBirth);
  const totalCumulativeTfsaRoom = calculateTfsaCumulativeRoom(yearTurned18, currentYear);
  const annualTfsaLimit = resolveTfsaAnnualLimit(currentYear);

  let projectedTfsaRoomAtRetirement = input.currentTfsaRoom;
  for (let age = input.currentAge; age < input.retirementAge; age += 1) {
    projectedTfsaRoomAtRetirement += annualTfsaLimit - input.annualTfsaContribution;
  }

  return {
    rrsp: {
      currentRoom: input.currentRrspRoom,
      annualNewRoom: annualNewRrspRoom,
      projectedRoomAtRetirement: projectedRrspRoomAtRetirement,
      overContribution: input.currentRrspRoom < -RRSP_RULES.overContributionBuffer,
    },
    tfsa: {
      currentRoom: input.currentTfsaRoom,
      totalCumulativeRoom: totalCumulativeTfsaRoom,
      annualLimit: annualTfsaLimit,
      projectedRoomAtRetirement: projectedTfsaRoomAtRetirement,
      overContribution: input.currentTfsaRoom < 0,
    },
  };
}
