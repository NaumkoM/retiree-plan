import { describe, expect, it } from 'vitest';
import { resolveTfsaAnnualLimit } from '../src/contributions/contribution-room.js';
import { findNextMoves } from '../src/optimization/next-moves.js';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { buildHouseholdProjection } from '../src/projection/household-input.js';

const thisYear = new Date().getFullYear();
const limit = (yearIndex: number) => resolveTfsaAnnualLimit(thisYear + yearIndex, 0);

const saver: CashFlowInput = {
  currentAge: 50,
  endAge: 70,
  province: 'ON',
  employmentIncome: 200_000,
  retirementAge: 60,
  annualExpenses: 60_000,
  inflationRate: 0,
  nominalReturnRate: 0,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 0,
  tfsaBalance: 0,
  nonRegBalance: 0,
  tfsaContribution: 20_000,
};
const run = (changes: Partial<CashFlowInput>) => runCashFlowProjection({ ...saver, ...changes });

describe('TFSA contributions stay within the room', () => {
  it('uses the unused room first, then only the new yearly limit', () => {
    const years = run({ tfsaRoom: { unused: 30_000, people: 1 } });
    const paidIn = years.slice(0, 4).map((y) => y.tfsaContributionYear);
    const second = Math.min(20_000, 10_000 + limit(1));
    expect(paidIn).toEqual([20_000, second, 10_000 + limit(1) - second + limit(2), limit(3)]);
    expect(years.find((y) => y.age === 60)!.tfsaContributionYear).toBe(0);
  });

  it('gives each person a limit', () => {
    expect(run({ tfsaRoom: { unused: 0, people: 2 } })[1].tfsaContributionYear).toBe(2 * limit(1));
  });

  it('invests what does not fit in the non-registered account', () => {
    const full = run({ tfsaRoom: { unused: 0, people: 1 } })[0];
    const open = run({})[0];
    expect(full.tfsaBalance).toBe(0);
    expect(full.nonRegBalance).toBe(20_000);
    expect(full.nonRegAcb).toBe(20_000);
    expect(full.totalNetWorth).toBeCloseTo(open.totalNetWorth, 0);
  });

  it('does not invest money the household does not have', () => {
    const years = run({ employmentIncome: 80_000, tfsaRoom: { unused: 0, people: 1 } });
    expect(years[0].nonRegBalance).toBeLessThan(5_000);
    expect(years[0].netCashFlow).toBeGreaterThanOrEqual(0);
  });

  it('gives withdrawn money its room back the next year', () => {
    // Spending is above pay, so the TFSA pays for part of every year.
    const short = { employmentIncome: 60_000, annualExpenses: 60_000, tfsaBalance: 100_000 };
    const [first, second] = run({ ...short, tfsaRoom: { unused: 0, people: 1 } });
    expect(first.tfsaWithdrawal).toBeGreaterThan(1_000);
    expect(second.tfsaContributionYear).toBeCloseTo(Math.min(20_000, limit(1) + first.tfsaWithdrawal), 0);
  });

  it('leaves contributions alone when no room is given', () => {
    expect(run({}).slice(0, 10).every((y) => y.tfsaContributionYear === 20_000)).toBe(true);
  });
});

describe('the stored plan', () => {
  const adult = (id: string, room: number | null) => ({
    id, name: id, province: 'ON', dateOfBirth: '1980-01-01', incomeSources: [], tfsaContributionRoom: room,
  });
  const child = { ...adult('child', null), dateOfBirth: `${thisYear - 8}-01-01` };
  const inputFor = (members: unknown[]) =>
    buildHouseholdProjection({ members, accounts: [] } as any, { retirementAge: 65 } as any)!.input as CashFlowInput;

  it("adds up the adults' recorded room and leaves children out", () => {
    expect(inputFor([adult('a', 40_000), adult('b', 30_000), child]).tfsaRoom).toEqual({ unused: 70_000, people: 2 });
  });

  it('sets no limit when an adult has no room recorded', () => {
    expect(inputFor([adult('a', 40_000), adult('b', null)]).tfsaRoom).toBeUndefined();
  });
});

describe('next moves', () => {
  it('does not use the same room twice', () => {
    const plan: CashFlowInput = {
      ...saver, nominalReturnRate: 0.05, tfsaContribution: 0, cashBalance: 200_000, rrspBalance: 300_000,
      members: [{ id: 'a', name: 'Alex', province: 'ON', currentAge: 50 }],
      memberIncomeSources: [{ memberId: 'a', type: 'Employment', annualAmount: 200_000 }],
    };
    const gain = (changes: Partial<CashFlowInput>) =>
      findNextMoves({ ...plan, ...changes }, { tfsaRoom: { a: 60_000 } }).moves.find((m) => m.id.startsWith('tfsa'));
    // The move fills the room this year, so later contributions of the plan find less of it.
    const limited = gain({ tfsaContribution: 15_000, tfsaRoom: { unused: 60_000, people: 1 } })!;
    const unlimited = gain({ tfsaContribution: 15_000 })!;
    expect(limited.title).toBe(unlimited.title);
    expect(limited.difference.afterTaxEstate).toBeLessThan(unlimited.difference.afterTaxEstate);
  });
});
