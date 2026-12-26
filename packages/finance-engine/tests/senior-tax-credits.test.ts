import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  calculateTotalTax,
  seniorCreditAmount,
  federalSeniorCredits,
} from '../src/tax/canadian-tax.js';
import { provincialFigures } from '../src/tax/provincial-figures.js';
import { runCashFlowProjection } from '../src/projection/cash-flow.js';
import { taxMembersWithPensionSplitting } from '../src/projection/household-tax.js';

const fed = federalSeniorCredits(2026);
const PROVINCIAL_SENIOR_CREDITS = provincialFigures(2026).seniorCredits;
const on = PROVINCIAL_SENIOR_CREDITS.ON!;
// Value of the full age amount and full pension amount in Ontario.
const AGE_CREDIT_ON = fed.ageAmount * 0.14 + on.ageAmount * 0.0505;
const PENSION_CREDIT_ON = fed.pensionAmount * 0.14 + on.pensionAmount * 0.0505;

describe('seniorCreditAmount', () => {
  it('gives no age amount before 65', () => {
    expect(seniorCreditAmount(fed, 30_000, { age: 64 })).toBe(0);
  });

  it('gives the full age amount at 65 on a modest income', () => {
    expect(seniorCreditAmount(fed, 30_000, { age: 65 })).toBe(9_208);
  });

  it('reduces the age amount by 15% of income over the threshold', () => {
    expect(seniorCreditAmount(fed, 66_432, { age: 70 })).toBeCloseTo(9_208 - 3_000, 6);
  });

  it('removes the age amount entirely on a high income', () => {
    expect(seniorCreditAmount(fed, 150_000, { age: 70 })).toBe(0);
  });

  it('caps the pension amount and gives it at any age', () => {
    expect(seniorCreditAmount(fed, 30_000, { age: 55, eligiblePensionIncome: 1_200 })).toBe(1_200);
    expect(seniorCreditAmount(fed, 30_000, { age: 55, eligiblePensionIncome: 40_000 })).toBe(2_000);
  });

  it("adds Saskatchewan's senior supplement whatever the income", () => {
    const sk = PROVINCIAL_SENIOR_CREDITS.SK!;
    expect(seniorCreditAmount(sk, 500_000, { age: 70 })).toBe(2_569);
  });

  it('gives nothing without a table or without credit details', () => {
    expect(seniorCreditAmount(PROVINCIAL_SENIOR_CREDITS.QC, 30_000, { age: 70 })).toBe(0);
    expect(seniorCreditAmount(fed, 30_000, undefined)).toBe(0);
  });
});

describe('calculateTotalTax with senior credits', () => {
  it('is unchanged without credit details', () => {
    expect(calculateTotalTax(40_000, 'ON', 1, undefined)).toEqual(calculateTotalTax(40_000, 'ON'));
  });

  it('lowers tax by the age and pension credits in Ontario', () => {
    const plain = calculateTotalTax(40_000, 'ON').totalTax;
    const senior = calculateTotalTax(40_000, 'ON', 1, { age: 70, eligiblePensionIncome: 20_000 }).totalTax;
    expect(plain - senior).toBeCloseTo(AGE_CREDIT_ON + PENSION_CREDIT_ON, 1);
  });

  it('applies only the federal credits in Quebec', () => {
    const plain = calculateTotalTax(40_000, 'QC');
    const senior = calculateTotalTax(40_000, 'QC', 1, { age: 70, eligiblePensionIncome: 20_000 });
    expect(senior.provincialTax).toBe(plain.provincialTax);
    expect(plain.federalTax - senior.federalTax).toBeCloseTo((9_208 + 2_000) * 0.14 * (1 - 0.165), 1);
  });

  it('never makes tax negative', () => {
    expect(calculateTotalTax(19_000, 'ON', 1, { age: 70, eligiblePensionIncome: 19_000 }).totalTax).toBe(0);
  });

  it('raises the marginal rate where the age amount is being reduced', () => {
    const plain = calculateTotalTax(60_000, 'ON').marginalRate;
    const senior = calculateTotalTax(60_000, 'ON', 1, { age: 70 }).marginalRate;
    expect(senior - plain).toBeCloseTo(0.15 * 0.14 + 0.15 * 0.0505, 3);
  });

  it('indexes the credit amounts with the brackets', () => {
    // BC, because Ontario's health premium is not indexed.
    const base = calculateTotalTax(50_000, 'BC', 1, { age: 70, eligiblePensionIncome: 10_000 }).totalTax;
    const later = calculateTotalTax(75_000, 'BC', 1.5, { age: 70, eligiblePensionIncome: 15_000 }).totalTax;
    expect(later).toBeCloseTo(base * 1.5, 1);
  });
});

describe('projection with senior credits', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  // A household on a single income source with no savings, so nothing but
  // the source is taxed. CPP and OAS start late to keep them out of the way.
  const retiree = (type: string) => ({
    currentAge: 63,
    endAge: 68,
    province: 'ON' as const,
    employmentIncome: 0,
    retirementAge: 60,
    annualExpenses: 10_000,
    inflationRate: 0,
    nominalReturnRate: 0.04,
    cppStartAge: 70,
    oasStartAge: 70,
    rrspBalance: 0,
    tfsaBalance: 0,
    nonRegBalance: 0,
    incomeSources: [{ type, annualAmount: 40_000, startAge: 60, endAge: 95 }],
  });

  it('gives the age amount from 65', () => {
    const years = runCashFlowProjection(retiree('Other'));
    const at64 = years.find((y) => y.age === 64)!.totalTax;
    const at65 = years.find((y) => y.age === 65)!.totalTax;
    expect(at64 - at65).toBeCloseTo(AGE_CREDIT_ON, 0);
  });

  it('gives the pension amount on pension income but not on other income', () => {
    const pension = runCashFlowProjection(retiree('Pension'));
    const other = runCashFlowProjection(retiree('Other'));
    expect(other[0].totalTax - pension[0].totalTax).toBeCloseTo(PENSION_CREDIT_ON, 0);
  });

  it('counts RRIF income as pension income only from 65', () => {
    const rrif = runCashFlowProjection(retiree('RRIF'));
    const other = runCashFlowProjection(retiree('Other'));
    const at = (ys: typeof rrif, age: number) => ys.find((y) => y.age === age)!.totalTax;
    expect(at(other, 64) - at(rrif, 64)).toBeCloseTo(0, 1);
    expect(at(other, 66) - at(rrif, 66)).toBeCloseTo(PENSION_CREDIT_ON, 0);
  });
});

describe('per-person tax with senior credits', () => {
  it("gives each person their own age and pension credits", () => {
    const person = (id: string) => ({
      id, province: 'BC' as const, age: 70, adult: true,
      incomeBeforeOas: 40_000, eligiblePension: 40_000, oasGross: 0,
      oasStartAge: 65, oasResidencyYears: 40,
    });
    const [a, b] = taxMembersWithPensionSplitting([person('a'), person('b')], 1);
    const expected = calculateTotalTax(40_000, 'BC', 1, { age: 70, eligiblePensionIncome: 40_000 }).totalTax;
    expect(a.tax).toBeCloseTo(expected, 1);
    expect(b.tax).toBeCloseTo(expected, 1);
    expect(a.tax).toBeLessThan(calculateTotalTax(40_000, 'BC').totalTax - 1_500);
  });

  it('lets a spouse with no pension claim the pension amount on split income', () => {
    const giver = {
      id: 'a', province: 'ON' as const, age: 70, adult: true,
      incomeBeforeOas: 120_000, eligiblePension: 120_000, oasGross: 0,
      oasStartAge: 65, oasResidencyYears: 40,
    };
    const taker = { ...giver, id: 'b', incomeBeforeOas: 0, eligiblePension: 0 };
    const [, b] = taxMembersWithPensionSplitting([giver, taker], 1);
    expect(b.pensionSplit).toBeGreaterThan(2_000);
    const withCredit = calculateTotalTax(b.taxable, 'ON', 1, { age: 70, eligiblePensionIncome: b.pensionSplit }).totalTax;
    expect(b.tax).toBeCloseTo(withCredit, 1);
  });
});
