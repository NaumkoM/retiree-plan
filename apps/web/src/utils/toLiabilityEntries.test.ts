import { describe, it, expect } from 'vitest';
import { buildProjectionPayload, toLiabilityEntries } from './buildProjectionPayload';

describe('toLiabilityEntries', () => {
  it('returns undefined with no debts', () => {
    expect(toLiabilityEntries(undefined)).toBeUndefined();
    expect(toLiabilityEntries([])).toBeUndefined();
    expect(toLiabilityEntries([{ balance: 0, interestRate: 0.05 }])).toBeUndefined();
  });

  it('maps stored debts to engine entries', () => {
    expect(toLiabilityEntries([
      { id: 'a', name: 'Mortgage', balance: 300000, interestRate: 0.05, annualPayment: 24000, payoffAge: null, interestDeductible: false, memberId: null },
      { id: 'b', name: 'Investment loan', balance: 500000, interestRate: 0.06, annualPayment: null, payoffAge: 65, interestDeductible: true, memberId: 'm1' },
    ])).toEqual([
      { name: 'Mortgage', balance: 300000, interestRate: 0.05, annualPayment: 24000 },
      { name: 'Investment loan', balance: 500000, interestRate: 0.06, payoffAge: 65, interestDeductible: true, memberId: 'm1' },
    ]);
  });

  it('is sent with the projection payload', () => {
    const payload: any = buildProjectionPayload(
      {
        members: [{ id: 'm1', name: 'A', dateOfBirth: '1980-01-01', province: 'ON', incomeSources: [] }],
        accounts: [],
        liabilities: [{ name: 'Car', balance: 10000, interestRate: 0.07, annualPayment: 4000 }],
      },
      {},
    );
    expect(payload.liabilities).toEqual([{ name: 'Car', balance: 10000, interestRate: 0.07, annualPayment: 4000 }]);
  });
});
