import { describe, it, expect } from 'vitest';
import { isNonRegistered, totalContribution } from './accountTypes';

describe('isNonRegistered', () => {
  it('accepts both spellings of a non-registered account', () => {
    expect(isNonRegistered('NON_REG')).toBe(true);
    expect(isNonRegistered('NON_REGISTERED')).toBe(true);
    expect(isNonRegistered('TFSA')).toBe(false);
    expect(isNonRegistered(undefined)).toBe(false);
  });
});

describe('totalContribution', () => {
  it('adds up every account of the type', () => {
    const accounts = [
      { type: 'RRSP', annualContribution: 5000 },
      { type: 'RRSP', annualContribution: 2500 },
      { type: 'TFSA', annualContribution: 7000 },
      { type: 'RRSP', annualContribution: null },
    ];
    expect(totalContribution(accounts, 'RRSP')).toBe(7500);
    expect(totalContribution(accounts, 'TFSA')).toBe(7000);
    expect(totalContribution(undefined, 'RRSP')).toBe(0);
  });
});
