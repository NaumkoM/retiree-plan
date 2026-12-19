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

describe('buildMemberPayload', () => {
  it('sends each member\'s age, retirement age and CPP estimate', async () => {
    const { buildMemberPayload } = await import('./buildProjectionPayload');
    const year = new Date().getFullYear();
    const out: any = buildMemberPayload([
      { id: 'a', name: 'A', province: 'ON', dateOfBirth: `${year - 44}-01-01`, retirementAge: 60, cppExpectedBenefit: 1200,
        incomeSources: [{ type: 'Employment', annualAmount: 100000 }, { type: 'CPP', annualAmount: 9000 }] },
      { id: 'b', name: 'B', province: 'ON', dateOfBirth: `${year - 43}-01-01`, retirementAge: 62, cppExpectedBenefit: null,
        incomeSources: [{ type: 'Pension', annualAmount: 30000, startAge: 60 }] },
    ], 'a');
    expect(out.members[0]).toMatchObject({ id: 'a', currentAge: 44, cppMonthlyAt65: 1200 });
    expect(out.members[0].retirementAge).toBeUndefined(); // the scenario sets the primary's
    expect(out.members[1]).toMatchObject({ id: 'b', currentAge: 43, retirementAge: 62 });
    expect(out.members[1].cppMonthlyAt65).toBeUndefined();
    expect(out.memberIncomeSources).toEqual([
      { memberId: 'a', type: 'Employment', annualAmount: 100000, startAge: undefined, endAge: undefined, indexToInflation: true },
      { memberId: 'b', type: 'Pension', annualAmount: 30000, startAge: 60, endAge: undefined, indexToInflation: true },
    ]);
  });
});
