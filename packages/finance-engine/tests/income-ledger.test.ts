import { describe, it, expect } from 'vitest';
import { runCashFlowProjection } from '../src/projection/cash-flow.js';
import { memberLine, prepareTaxYear, provinceAt, sharedLine, WHOLE_HOUSEHOLD, type TaxPayer } from '../src/projection/household-tax.js';
import { calculateTaxOwed } from '../src/tax/canadian-tax.js';

describe('a year of household tax', () => {
  const shares = { a: 0.6, b: 0.4 };
  const lines = [
    memberLine('other', 150_000, { a: 100_000, b: 50_000 }),
    sharedLine('rrspWithdrawal', 20_000, shares),
    sharedLine('rrspDeduction', -10_000, shares),
    sharedLine('capitalGain', 5_000, shares),
  ];
  const person = (id: string, more: Partial<TaxPayer> = {}): TaxPayer =>
    ({ id, province: 'ON', age: 50, adult: true, eligiblePension: 0, oasGross: 0, oasStartAge: 65, ...more });
  const owed = (income: number, province: 'ON' | 'QC' = 'ON') => calculateTaxOwed(income, province, 1, { age: 50 }).totalTax;

  it('taxes each person on their part of every line', () => {
    const year = prepareTaxYear([person('a'), person('b')], 1);
    const settled = year.settle(lines);
    expect(settled.people.map((p) => p.taxable)).toEqual([109_000, 56_000]);
    expect(settled.totalTax).toBeCloseTo(owed(109_000) + owed(56_000), 2);
    // With no OAS and nothing to split, the first guess is already the answer.
    expect(year.estimate(lines)).toEqual({ taxableIncome: 165_000, tax: settled.totalTax });
  });

  it('taxes each person where they live', () => {
    const { people } = prepareTaxYear([person('a', { province: 'QC' }), person('b')], 1).settle(lines);
    expect(people.map((p) => p.tax)).toEqual([owed(109_000, 'QC'), owed(56_000)]);
  });

  it('taxes a household without members as one person with all of it', () => {
    const settled = prepareTaxYear([person(WHOLE_HOUSEHOLD)], 1).settle(lines);
    expect(settled.totalTax).toBeCloseTo(owed(165_000), 2);
  });

  it('charges nothing on a deduction alone, or to someone with no part of a line', () => {
    const year = prepareTaxYear([person('a'), person('c')], 1);
    expect(year.settle([sharedLine('rrspDeduction', -10_000, shares)]).totalTax).toBe(0);
    expect(year.settle(lines).people[1].taxable).toBe(0);
  });
});

describe('provinceAt', () => {
  const plan = { province: 'ON' as const, provinceChanges: [{ fromAge: 70, province: 'BC' as const }, { fromAge: 60, province: 'QC' as const }] };

  it('is the latest move, for everyone, and each person\'s own province before any', () => {
    expect([59, 60, 75].map((age) => provinceAt(plan, age))).toEqual(['ON', 'QC', 'BC']);
    expect([59, 60].map((age) => provinceAt(plan, age, 'AB'))).toEqual(['AB', 'QC']);
  });
});

describe('OAS clawback income', () => {
  // Working past 65 with OAS on and a high salary, so the clawback applies.
  const input = {
    currentAge: 66,
    endAge: 67,
    province: 'ON' as const,
    employmentIncome: 160_000,
    retirementAge: 70,
    annualExpenses: 60_000,
    inflationRate: 0.02,
    nominalReturnRate: 0.05,
    cppStartAge: 70,
    oasStartAge: 65,
    rrspBalance: 100_000,
    tfsaBalance: 0,
    nonRegBalance: 0,
    tfsaContribution: 0,
  };

  it('is lowered by RRSP contributions, like taxable income', () => {
    const without = runCashFlowProjection({ ...input, rrspContribution: 0 })[0];
    const withDeduction = runCashFlowProjection({ ...input, rrspContribution: 20_000 })[0];
    expect(without.oasClawback).toBeGreaterThan(0);
    expect(withDeduction.oasClawback).toBeLessThan(without.oasClawback);
  });
});
