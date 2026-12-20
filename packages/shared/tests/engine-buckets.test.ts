import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_TYPES,
  KNOWN_ACCOUNT_TYPES,
  bucketAccounts,
  engineBucketOf,
  isNonRegisteredType,
} from '../src/index';

describe('account types and engine buckets', () => {
  it('knows every type the schema accepts, and nothing more', () => {
    expect([...KNOWN_ACCOUNT_TYPES].sort()).toEqual([...ACCOUNT_TYPES].sort());
  });

  it('gives every known type a pool or a reason', () => {
    const accounts = KNOWN_ACCOUNT_TYPES.map((type) => ({ type, balance: 100 }));
    const { balances, excluded } = bucketAccounts(accounts);
    const counted = Object.values(balances).reduce((a, b) => a + b, 0);
    expect(counted + excluded.reduce((a, e) => a + e.balance, 0)).toBe(100 * accounts.length);
    for (const entry of excluded) expect(entry.reason).toMatch(/\w/);
  });

  it('counts locked-in and pension savings with RRSP savings', () => {
    for (const type of ['RRSP', 'RRIF', 'LIRA', 'LIF', 'PENSION']) expect(engineBucketOf(type)).toBe('rrsp');
  });

  it('accepts both spellings of a non-registered account', () => {
    expect(isNonRegisteredType('NON_REG')).toBe(true);
    expect(isNonRegisteredType('NON_REGISTERED')).toBe(true);
    expect(isNonRegisteredType('TFSA')).toBe(false);
    expect(isNonRegisteredType(undefined)).toBe(false);
  });

  it('reports what it leaves out instead of dropping it', () => {
    const { balances, excluded } = bucketAccounts([
      { id: 'a', name: 'Kids RESP', type: 'RESP', balance: 20_000 },
      { id: 'b', name: 'Holdco', type: 'CORPORATE', balance: 50_000 },
      { id: 'c', name: 'Margin', type: 'MARGIN', balance: 1_000 },
      { id: 'd', name: 'Empty RESP', type: 'RESP', balance: 0 },
      { id: 'e', name: 'LIRA', type: 'LIRA', balance: 30_000 },
    ]);
    expect(balances.rrsp).toBe(30_000);
    expect(excluded.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(excluded[2].reason).toContain('MARGIN');
  });

  it('totals every contribution and weights returns by balance', () => {
    const { contributions, returnRates } = bucketAccounts([
      { type: 'RRSP', balance: 30_000, annualContribution: 5_000, estimatedReturnRate: 0.05 },
      { type: 'RRSP', balance: 10_000, annualContribution: 2_500, estimatedReturnRate: 0.09 },
      { type: 'TFSA', balance: 0, annualContribution: 7_000, estimatedReturnRate: 0.04 },
    ]);
    expect(contributions.rrsp).toBe(7_500);
    expect(contributions.tfsa).toBe(7_000);
    expect(returnRates.rrsp).toBeCloseTo(0.06);
    expect(returnRates.tfsa).toBe(0.04);
    expect(returnRates.cash).toBeUndefined();
  });
});
