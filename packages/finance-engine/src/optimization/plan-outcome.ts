/**
 * What a plan comes to, in today's dollars, and the two harder versions of it that advice is
 * checked against. Shared by the tools that compare one plan with another.
 */
import type { ProjectionYear } from '@retiree-plan/shared';
import { firstShortfallYearIndex, resolveReturnRate, type CashFlowInput, type SpendingPhase } from '../projection/cash-flow.js';
import { afterTaxEstateOf } from './withdrawal-optimizer.js';

/** How much lower returns are, and how many years longer life is, in the harder versions. */
const LOWER_RETURN = 0.01;
const LONGER_LIFE_YEARS = 5;

/** What a plan comes to. Every amount is in today's dollars. */
export interface PlanOutcome {
  /** What is left at the end of the plan after the final tax bill. */
  afterTaxEstate: number;
  /** Spending the plan can't pay for, added up over every year. */
  unpaidSpending: number;
  /** First age at which the plan runs short, or null when it never does. */
  firstShortfallAge: number | null;
  lifetimeTax: number;
  /** CPP and OAS received, after any OAS clawback. */
  governmentBenefits: number;
  debtInterest: number;
}

/** One year of a plan, in today's dollars. */
export interface PlanYear {
  year: number;
  age: number;
  netWorth: number;
  income: number;
  tax: number;
  spending: number;
}

/** Turns an amount at `age` into today's dollars. */
export const realFactor = (input: CashFlowInput, age: number) => Math.pow(1 + input.inflationRate, input.currentAge - age);

/** The share of full spending in effect at an age. */
export function spendingFactorAt(phases: readonly SpendingPhase[] | undefined, age: number): number {
  return [...(phases ?? [])].sort((a, b) => b.fromAge - a.fromAge).find((p) => p.fromAge <= age)?.factor ?? 1;
}

/** Sums a projection up in today's dollars. */
export function outcomeOf(input: CashFlowInput, years: ProjectionYear[]): PlanOutcome {
  const total = (amount: (y: ProjectionYear) => number) =>
    Math.round(years.reduce((sum, y) => sum + amount(y) * realFactor(input, y.age), 0));
  const last = years[years.length - 1];
  const short = firstShortfallYearIndex(years);
  return {
    afterTaxEstate: last ? Math.round(afterTaxEstateOf(last, input) * realFactor(input, last.age)) : 0,
    unpaidSpending: total((y) => (y.netCashFlow < -1 ? -y.netCashFlow : 0)),
    firstShortfallAge: short === -1 ? null : years[short].age,
    lifetimeTax: total((y) => y.totalTax),
    governmentBenefits: total((y) => y.cppIncome + y.oasIncome),
    debtInterest: total((y) => y.debtInterest ?? 0),
  };
}

export function planYears(input: CashFlowInput, years: ProjectionYear[]): PlanYear[] {
  return years.map((y) => {
    const real = (n: number) => Math.round(n * realFactor(input, y.age));
    return {
      year: y.year,
      age: y.age,
      netWorth: real(y.totalNetWorth),
      income: real(y.totalIncome),
      tax: real(y.totalTax),
      spending: real(y.expenses),
    };
  });
}

/** The same plan with every year's return lower. */
export function withLowerReturns(input: CashFlowInput): CashFlowInput {
  return {
    ...input,
    yearlyReturnRates: Array.from({ length: input.endAge - input.currentAge + 1 }, (_, i) =>
      (input.yearlyReturnRates?.[i] ?? resolveReturnRate(input.currentAge + i, input.nominalReturnRate, input.glidePathSteps)) - LOWER_RETURN),
  };
}

/** The same plan lasting longer. */
export const withLongerLife = (input: CashFlowInput): CashFlowInput => ({ ...input, endAge: input.endAge + LONGER_LIFE_YEARS });
