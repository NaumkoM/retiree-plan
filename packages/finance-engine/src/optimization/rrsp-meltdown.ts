/**
 * RRSP/RRIF Meltdown Optimizer
 *
 * Calculates the optimal annual RRSP→taxable withdrawal amounts before
 * mandatory RRIF conversion age (71) to:
 *  - Level out annual income and minimize lifetime tax
 *  - Avoid (or reduce) OAS clawback zone
 *  - Minimize estate tax on RRSP/RRIF lump-sum deemed disposition
 */

import { calculateTotalTax } from '../tax/canadian-tax.js';
import { calculateOasBenefit } from '../benefits/government.js';
import { getRRIFMinRate } from '../projection/cash-flow.js';
import { governmentFigures, type Province } from '@retiree-plan/shared';

export interface MeltdownInput {
  /** Current age */
  currentAge: number;
  /** Age at which RRIF conversion is mandatory (default 71) */
  rrifConversionAge?: number;
  /** Current RRSP / RRIF balance */
  rrspBalance: number;
  /** Other annual taxable income outside of RRSP (pension, CPP, OAS, etc.) */
  otherAnnualIncome: number;
  /** Province of residence */
  province: string;
  /** Expected nominal annual return on RRSP investments */
  expectedReturn?: number;
  /** OAS clawback threshold, today's dollars. Default: the published threshold. */
  oasClawbackThreshold?: number;
  /** Inflation, applied to other income and the tax tables. Default 0.02. */
  inflationRate?: number;
  /** Last age compared. What is left in the RRSP or RRIF is taxed that year. Default 90. */
  endAge?: number;
}

export interface MeltdownYear {
  age: number;
  rrspBalanceStart: number;
  optimalWithdrawal: number;
  totalTaxableIncome: number;
  totalTax: number;
  effectiveRate: number;
  rrspBalanceEnd: number;
}

export interface MeltdownResult {
  /** The years before RRIF conversion, in each year's own dollars. */
  years: MeltdownYear[];
  /**
   * Income tax and OAS clawback to `endAge`, each year discounted to today at the expected return.
   * Discounting makes the two comparable: tax paid early also gives up the growth on that money.
   */
  totalTaxNoMeltdown: number;
  totalTaxWithMeltdown: number;
  taxSavings: number;
  strategy: string;
}

/**
 * Binary-search for the withdrawal amount that brings total income
 * just below `targetIncome`.
 */
function findWithdrawalToTargetIncome(
  otherIncome: number,
  targetIncome: number,
  maxWithdrawal: number,
): number {
  const room = Math.max(0, targetIncome - otherIncome);
  return Math.min(room, maxWithdrawal);
}

export function optimizeRrspMeltdown(input: MeltdownInput): MeltdownResult {
  const {
    currentAge,
    rrifConversionAge = 71,
    rrspBalance,
    otherAnnualIncome,
    province,
    expectedReturn = 0.06,
    oasClawbackThreshold = governmentFigures().oas.clawbackThreshold,
    inflationRate = 0.02,
    endAge = 90,
  } = input;
  const lastAge = Math.max(currentAge, endAge);

  const yearsUntilRrif = Math.max(0, rrifConversionAge - currentAge);
  const targetIncome = Math.min(oasClawbackThreshold * 0.98, otherAnnualIncome + 40000);

  // One life of the RRSP: planned withdrawals before RRIF conversion, the RRIF
  // minimum after it, and whatever is left taxed at the end.
  const run = (meltdown: boolean): { years: MeltdownYear[]; presentValueOfTax: number } => {
    const years: MeltdownYear[] = [];
    let balance = rrspBalance;
    let presentValueOfTax = 0;

    for (let age = currentAge; age <= lastAge; age++) {
      const i = age - currentAge;
      const index = Math.pow(1 + inflationRate, i);
      const other = otherAnnualIncome * index;
      const balanceStart = balance;
      const available = balance * (1 + expectedReturn);

      let withdrawal: number;
      if (age === lastAge) withdrawal = available;
      else if (age >= rrifConversionAge) withdrawal = Math.min(available, balanceStart * getRRIFMinRate(age));
      else withdrawal = meltdown ? findWithdrawalToTargetIncome(other, targetIncome * index, available) : 0;
      balance = available - withdrawal;

      const income = other + withdrawal;
      const incomeTax = calculateTotalTax(income, province as Province, index, { age }).totalTax;
      // `otherAnnualIncome` already holds the OAS, so only the clawback is counted here.
      const oas = (netIncome: number) =>
        calculateOasBenefit({ startAge: 65, age, netIncome, indexFactor: index });
      const clawback = age >= 65 && income > oasClawbackThreshold * index ? oas(0) - oas(income) : 0;
      presentValueOfTax += (incomeTax + clawback) / Math.pow(1 + expectedReturn, i);

      if (age < rrifConversionAge && age < lastAge && balanceStart > 0) {
        years.push({
          age,
          rrspBalanceStart: cents(balanceStart),
          optimalWithdrawal: cents(withdrawal),
          totalTaxableIncome: cents(income),
          totalTax: cents(incomeTax),
          effectiveRate: income > 0 ? parseFloat((incomeTax / income).toFixed(4)) : 0,
          rrspBalanceEnd: cents(Math.max(0, balance)),
        });
      }
    }
    return { years, presentValueOfTax };
  };

  const withMeltdown = run(true);
  const noMeltdown = run(false);
  const taxSavings = Math.max(0, noMeltdown.presentValueOfTax - withMeltdown.presentValueOfTax);
  const dollars = (n: number) => n.toLocaleString('en-CA', { maximumFractionDigits: 0 });
  const strategy =
    taxSavings > 0 && yearsUntilRrif > 0
      ? `Withdraw $${dollars(withMeltdown.years[0]?.optimalWithdrawal ?? 0)} per year from RRSP to level income to ~$${dollars(targetIncome)}/yr`
      : 'No meltdown beneficial: drawing the RRSP early would not lower lifetime tax';

  return {
    years: withMeltdown.years,
    totalTaxNoMeltdown: cents(noMeltdown.presentValueOfTax),
    totalTaxWithMeltdown: cents(withMeltdown.presentValueOfTax),
    taxSavings: cents(taxSavings),
    strategy,
  };
}

function cents(n: number): number {
  return Math.round(n * 100) / 100;
}
