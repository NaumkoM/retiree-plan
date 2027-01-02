import type { AccountType, ScenarioParameters } from '../schemas/index.js';

/** Represents a user in the system */
export interface User {
  id: string;
  email: string;
  name?: string;
  createdAt: string;
  updatedAt: string;
}

/** Represents a household */
export interface Household {
  id: string;
  name: string;
  userId: string;
  members: HouseholdMember[];
  accounts: Account[];
  scenarios: Scenario[];
  realEstateProperties?: RealEstate[];
  /** Debts owed by the household: mortgages, loans, lines of credit. */
  liabilities?: Liability[];
  goals?: Goal[];
  createdAt: string;
  updatedAt: string;
}

/** Kinds of debt a household can record. */
export type LiabilityType =
  | 'MORTGAGE'
  | 'INVESTMENT_LOAN'
  | 'LINE_OF_CREDIT'
  | 'CAR_LOAN'
  | 'STUDENT_LOAN'
  | 'CREDIT_CARD'
  | 'OTHER';

/** A debt owed by the household. */
export interface Liability {
  id: string;
  householdId: string;
  name: string;
  liabilityType: LiabilityType | string;
  /** Amount owed today. */
  balance: number;
  /** Annual interest rate as a decimal, e.g. 0.05 for 5%. */
  interestRate: number;
  /** Total paid per year. Empty means interest-only. */
  annualPayment?: number | null;
  /** Age of the primary member when the rest is repaid in full. */
  payoffAge?: number | null;
  /** Interest is tax-deductible (e.g. money borrowed to invest). */
  interestDeductible: boolean;
  /** Member who claims the deductible interest. Empty splits it evenly. */
  memberId?: string | null;
  /** The non-registered account this money was borrowed to buy (ADR 0021). */
  investmentAccountId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/** Represents a member of a household */
export interface HouseholdMember {
  id: string;
  name: string;
  dateOfBirth: string;
  province: string;
  rrspContributionRoom?: number | null;
  tfsaContributionRoom?: number | null;
  priorYearIncome?: number | null;
  cppExpectedBenefit?: number | null;
  householdId: string;
}

/** Represents a financial account */
export interface Account {
  id: string;
  name: string;
  type: AccountType;
  balance: number;
  currency: string;
  annualContribution: number;
  /**
   * Optional per-account annual return/interest rate.
   * When set, the projection engine uses this rate for this account's growth
   * instead of the scenario's base expected return rate.
   * Null = use the scenario default.
   */
  estimatedReturnRate: number | null;
  equityPercent: number | null;
  fixedIncomePercent: number | null;
  alternativesPercent: number | null;
  cashPercent: number | null;
  /** Adjusted cost basis for non-registered accounts — used for ACB tracking and capital gains on withdrawal. */
  costBasis: number | null;
  /** Dividends and interest a non-registered account paid over the last 12 months. Null = not recorded. */
  annualInvestmentIncome: number | null;
  /** True if this RRSP account was opened as a spousal RRSP. */
  isSpousalRrsp: boolean;
  /** Member ID of the spouse who makes contributions (claimant of the deduction). */
  contributorMemberId: string | null;
  /** Member ID of the spouse who holds and withdraws from the plan (annuitant). */
  annuitantMemberId: string | null;
  /** Tax year of the most recent spousal RRSP contribution — needed for 3-year attribution rule. */
  lastContributionYear: number | null;
  /** Historical member attribution records used for ownership/tax allocation. */
  taxAttributionHistory?: AccountTaxAttributionHistory[];
  householdId: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountTaxAttributionHistory {
  id: string;
  accountId: string;
  effectiveYear: number;
  mode: 'JOINT_UNSPECIFIED' | 'SINGLE_MEMBER' | 'JOINT_PERCENTAGE' | string;
  primaryMemberId: string | null;
  secondaryMemberId: string | null;
  primaryPercentage: number | null;
  secondaryPercentage: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemberYearBreakdown {
  memberId: string;
  memberName: string;
  province: string;
  income: number;
  rrspWithdrawal: number;
  tfsaWithdrawal: number;
  nonRegWithdrawal: number;
  cashWithdrawal: number;
  tax: number;
  /** This person's own CPP for the year (when members carry their own ages). */
  cppIncome?: number;
  /** This person's own OAS after their own clawback. */
  oasIncome?: number;
  /** OAS this person repays because of their own income. */
  oasClawback?: number;
  /**
   * Eligible pension income moved by pension splitting: positive when this
   * person reports income from their spouse, negative when they give it.
   */
  pensionSplit?: number;
}

/** Represents a planning scenario */
export interface Scenario {
  id: string;
  name: string;
  description?: string;
  parameters: ScenarioParameters;
  householdId: string;
  createdAt: string;
  updatedAt: string;
}

/** A single year in a cash-flow projection */
export interface ProjectionYear {
  year: number;
  age: number;
  grossIncome: number;
  /** All entered income: pay, pensions, rent and anything else but CPP and OAS. */
  employmentIncome: number;
  /** The part of `employmentIncome` that is pay or self-employment income. */
  workIncome?: number;
  /** The part of `employmentIncome` from workplace pensions and annuities. Money drawn from a pension account is in `rrspWithdrawal`. */
  pensionIncome?: number;
  cppIncome: number;
  oasIncome: number;
  rrspWithdrawal: number;
  tfsaWithdrawal: number;
  nonRegWithdrawal: number;
  otherIncome: number;
  totalIncome: number;
  federalTax: number;
  provincialTax: number;
  totalTax: number;
  /** CPP, CPP2 and EI paid on work income this year; already taken off `netIncome`. */
  payrollContributions?: number;
  netIncome: number;
  expenses: number;
  netCashFlow: number;
  /** Living spending this year, before debt payments (`expenses` includes them). */
  livingExpenses?: number;
  /** Debt payments made this year (principal and interest); included in `expenses`. */
  debtPayments?: number;
  /** Interest paid on debts this year. */
  debtInterest?: number;
  /** Total still owed on debts at the end of this year; `totalNetWorth` is net of it. */
  liabilityBalance?: number;
  rrspBalance: number;
  tfsaBalance: number;
  nonRegBalance: number;
  totalNetWorth: number;
  /** Mandatory RRIF minimum withdrawal applied this year (0 before age 71) */
  rrifMinimum?: number;
  /** OAS clawback (recovery tax) deducted from OAS this year */
  oasClawback?: number;
  /** Annual tax drag applied to non-registered account growth */
  nonRegTaxDrag?: number;
  /** Interest and dividends the non-registered account paid out, taxed this year and reinvested */
  nonRegIncome?: number;
  /** Value of the property still owned; not part of totalNetWorth */
  propertyValue?: number;
  /** What selling property added to savings this year */
  propertySaleProceeds?: number;
  /** Nominal portfolio return rate actually used this year (glide path aware) */
  appliedReturnRate?: number;
  /** Spending step-down factor in effect this year */
  spendingFactor?: number;
  /** True in a year spending was cut because savings were low (ADR 0022). Left out otherwise. */
  spendingCutForMarkets?: boolean;
  /** RRSP contribution made this year (0 during retirement) */
  rrspContributionYear?: number;
  /** TFSA contribution made this year (0 during retirement) */
  tfsaContributionYear?: number;
  /** After-expenses surplus reinvested to non-reg this year */
  surplusToNonReg?: number;
  /** RRSP room generated this year that was not used (0 during retirement) */
  unusedRrspRoom?: number;
  /** TFSA annual room not used this year (0 during retirement) */
  unusedTfsaRoom?: number;
  /** Balance in the cash/savings bucket (bank accounts not actively invested) */
  cashBalance?: number;
  /** Cash withdrawn from savings bucket to cover shortfall this year */
  cashWithdrawal?: number;
  /** Surplus directed to the cash savings bucket (when investSurplus=false) */
  surplusToCash?: number;
  /** Running adjusted cost basis of the non-registered account at end of this year. */
  nonRegAcb?: number;
  /** Capital gain included in income this year from non-reg withdrawal (50% inclusion rate already applied). */
  nonRegCapitalGain?: number;
  /** Still owed on loans that bought an account (ADR 0021); part of `liabilityBalance`. Left out without such a loan. */
  investmentLoanBalance?: number;
  /** What those accounts are worth; part of `nonRegBalance`. */
  investmentLoanAccount?: number;
  /** Repaid on those loans from the accounts' payouts. Not part of `debtPayments`: it never reached the household. */
  loanRepaidFromPayouts?: number;
  /** Repaid on those loans by selling. `nonRegWithdrawal` counts only what was left to spend. */
  loanRepaidFromSales?: number;
  /** Repaid on those loans from pay, with savings that no longer fit the TFSA (ADR 0024). Not part of `debtPayments` or `surplusToNonReg`. */
  loanRepaidFromSavings?: number;
  /** Withdrawal strategy id in effect this year. */
  withdrawalStrategy?: string;
  /** Per-member income/withdrawal/tax breakdown for this year. */
  memberBreakdown?: MemberYearBreakdown[];
}

/** Result of a cash-flow projection */
export interface ProjectionResult {
  scenarioId: string;
  scenarioName: string;
  years: ProjectionYear[];
  summary: {
    totalLifetimeTax: number;
    totalLifetimeIncome: number;
    portfolioDepletionAge: number | null;
    finalNetWorth: number;
  };
}

/** Result of a Monte Carlo simulation */
export interface MonteCarloResult {
  scenarioId: string;
  trials: number;
  successRate: number;
  percentiles: {
    p5: ProjectionYear[];
    p25: ProjectionYear[];
    p50: ProjectionYear[];
    p75: ProjectionYear[];
    p95: ProjectionYear[];
  };
  distributionByYear: {
    year: number;
    min: number;
    p5: number;
    p25: number;
    median: number;
    p75: number;
    p95: number;
    max: number;
  }[];
}

/** Represents a real estate property */
export interface RealEstate {
  id: string;
  name: string;
  propertyType: string;
  currentValue: number;
  purchasePrice: number;
  annualAppreciation: number;
  grossRentalIncome: number | null;
  rentalExpenses: number | null;
  sellAtAge: number | null;
  netProceedsPercent: number;
  householdId: string;
  createdAt: string;
  updatedAt: string;
}

/** Represents a retirement goal */
export interface Goal {
  id: string;
  name: string;
  description: string | null;
  targetAmount: number;
  targetAge: number | null;
  priority: string;
  category: string;
  householdId: string;
  createdAt: string;
  updatedAt: string;
}

/** A contextual retirement insight/recommendation */
export interface Insight {
  id: string;
  title: string;
  description: string;
  dollarImpact: number;
  priority: 'high' | 'medium' | 'low';
  linkTo: string;
  category: 'tax' | 'benefits' | 'investment' | 'estate';
}
