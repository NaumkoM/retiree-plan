import { describe, it, expect } from 'vitest';
import {
  householdTaxableIncome,
  memberIncome,
  memberLine,
  memberTaxableIncome,
  runCashFlowProjection,
  sharedLine,
} from '../src/projection/cash-flow.js';

describe('income ledger', () => {
  const shares = { a: 0.6, b: 0.4 };
  const lines = [
    memberLine('employment', 150_000, { a: 100_000, b: 50_000 }),
    sharedLine('rrspWithdrawal', 20_000, shares),
    sharedLine('rrspDeduction', -10_000, shares),
    sharedLine('capitalGain', 5_000, shares),
  ];

  it('adds every line for the household', () => {
    expect(householdTaxableIncome(lines)).toBe(165_000);
  });

  it('leaves out the kinds asked for', () => {
    expect(householdTaxableIncome(lines, ['rrspDeduction'])).toBe(175_000);
  });

  it('splits shared lines by member share', () => {
    expect(memberIncome(lines, 'a')).toBeCloseTo(100_000 + 12_000 - 6_000 + 3_000);
    expect(memberIncome(lines, 'b')).toBeCloseTo(50_000 + 8_000 - 4_000 + 2_000);
  });

  it('never reports negative taxable income', () => {
    const deductionOnly = [sharedLine('rrspDeduction', -10_000, shares)];
    expect(memberIncome(deductionOnly, 'a')).toBe(-6_000);
    expect(memberTaxableIncome(deductionOnly, 'a')).toBe(0);
    expect(householdTaxableIncome(deductionOnly)).toBe(0);
  });

  it('gives a member missing from a line nothing from it', () => {
    expect(memberIncome(lines, 'c')).toBe(0);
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
