import { describe, it, expect } from 'vitest';
import { buildProjectionPayload, jointOwnerIdsOf } from '../src/projection/household-input';
import { runCashFlowProjection, stepLiabilities } from '../src/projection/cash-flow.js';

// Two parents and two young children, with savings that carry no recorded owner
// (as when they are synced in from another app).
const today = new Date('2026-12-21T12:00:00Z');
const household = {
  members: [
    { id: 'mum', name: 'Parent A', province: 'ON', dateOfBirth: '1983-03-01', incomeSources: [] },
    { id: 'dad', name: 'Parent B', province: 'ON', dateOfBirth: '1982-06-01', incomeSources: [] },
    { id: 'kid1', name: 'Child A', province: 'ON', dateOfBirth: '2018-05-01', incomeSources: [] },
    { id: 'kid2', name: 'Child B', province: 'ON', dateOfBirth: '2021-09-01', incomeSources: [] },
  ],
  accounts: [
    { id: 'nr', type: 'NON_REG', balance: 1_300_000, annualContribution: 0 },
    { id: 'rr', type: 'RRSP', balance: 800_000, annualContribution: 0 },
    { id: 'tf', type: 'TFSA', balance: 160_000, annualContribution: 0 },
  ],
};
const params = { lifeExpectancy: 95, retirementAge: 65, annualExpenses: 130_000 };

describe('children in a household plan', () => {
  it('are not joint owners of savings with no recorded owner', () => {
    expect(jointOwnerIdsOf(household.members, today)).toEqual(['mum', 'dad']);

    const payload = buildProjectionPayload(household, params, null, { today }) as any;
    const rows = payload.memberTypeShareTimeline.filter((r: any) => r.effectiveYear === 2026);
    const share = (id: string, key: string) => rows.find((r: any) => r.memberId === id)[key];
    for (const key of ['rrspShare', 'tfsaShare', 'nonRegShare', 'cashShare']) {
      expect(share('mum', key)).toBeCloseTo(0.5, 6);
      expect(share('dad', key)).toBeCloseTo(0.5, 6);
      expect(share('kid1', key)).toBe(0);
      expect(share('kid2', key)).toBe(0);
    }
  });

  it('pay the children no withdrawals and no tax in retirement', () => {
    const payload = buildProjectionPayload(household, params, null, { today }) as any;
    const years = runCashFlowProjection(payload);
    const retired = years.filter((y) => y.age >= 65 && y.memberBreakdown?.length);
    expect(retired.length).toBeGreaterThan(0);
    for (const y of retired) {
      for (const kid of y.memberBreakdown!.filter((m) => m.memberId.startsWith('kid'))) {
        expect(kid.rrspWithdrawal + kid.tfsaWithdrawal + kid.nonRegWithdrawal + kid.cashWithdrawal).toBe(0);
        expect(kid.tax).toBe(0);
      }
    }
    // The parents still draw the money the household spends.
    const first = retired[0].memberBreakdown!;
    const parentDraw = first
      .filter((m) => !m.memberId.startsWith('kid'))
      .reduce((s, m) => s + m.rrspWithdrawal + m.tfsaWithdrawal + m.nonRegWithdrawal + m.cashWithdrawal, 0);
    expect(parentDraw).toBeGreaterThan(0);
  });

  it('give the children no share of deductible interest on a household debt', () => {
    const loan = { name: 'Investment loan', balance: 600_000, interestRate: 0.05, interestDeductible: true };
    const y = stepLiabilities([loan], [600_000], 50, ['mum', 'dad', 'kid1', 'kid2'], ['mum', 'dad']);
    expect(y.deductibleByMember.mum).toBeCloseTo(15_000, 2);
    expect(y.deductibleByMember.dad).toBeCloseTo(15_000, 2);
    expect(y.deductibleByMember.kid1).toBe(0);
    expect(y.deductibleByMember.kid2).toBe(0);

    // And through the whole projection: the children's taxes stay at nothing.
    const payload = buildProjectionPayload(
      { ...household, liabilities: [loan] }, params, null, { today },
    ) as any;
    for (const year of runCashFlowProjection(payload)) {
      for (const kid of (year.memberBreakdown ?? []).filter((m) => m.memberId.startsWith('kid'))) {
        expect(kid.tax).toBe(0);
      }
    }
  });

  it('still split evenly when no member has a birth date', () => {
    const noDates = household.members.map(({ dateOfBirth, ...m }) => m);
    expect(jointOwnerIdsOf(noDates, today)).toEqual(['mum', 'dad', 'kid1', 'kid2']);
  });
});
