import { describe, expect, it } from 'vitest';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { afterTaxEstateOf } from '../src/optimization/withdrawal-optimizer.js';
import { findNextMoves, UnknownMoveError, type NextMove } from '../src/optimization/next-moves.js';

const couple: CashFlowInput = {
  currentAge: 50,
  endAge: 92,
  province: 'ON',
  employmentIncome: 0,
  retirementAge: 60,
  annualExpenses: 95_000,
  inflationRate: 0.021,
  nominalReturnRate: 0.05,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 700_000,
  tfsaBalance: 150_000,
  nonRegBalance: 500_000,
  nonRegInitialAcb: 300_000,
  cashBalance: 100_000,
  rrspContribution: 15_000,
  members: [
    { id: 'a', name: 'Alex', province: 'ON', currentAge: 50, cppMonthlyAt65: 1_200 },
    { id: 'b', name: 'Sam', province: 'ON', currentAge: 48, retirementAge: 60, cppMonthlyAt65: 900 },
    { id: 'c', name: 'Kid', province: 'ON', currentAge: 9, retirementAge: 65 },
  ],
  memberIncomeSources: [
    { memberId: 'a', type: 'Employment', annualAmount: 120_000 },
    { memberId: 'b', type: 'Employment', annualAmount: 70_000, endAge: 59 },
    { memberId: 'b', type: 'Pension', annualAmount: 12_000, startAge: 60 },
  ],
};
const debt = { name: 'Line of credit', balance: 60_000, interestRate: 0.09 };
const room = { tfsaRoom: { a: 40_000, b: 30_000 } };
const move = (moves: NextMove[], prefix: string) => moves.find((m) => m.id.startsWith(prefix));
const kinds = (moves: NextMove[]) => new Set(moves.map((m) => m.id.split(':')[0]));

describe('findNextMoves', () => {
  it('measures a move by the full projection, in today\'s dollars', () => {
    const { moves, plan } = findNextMoves(couple);
    const cpp = move(moves, 'cpp:a')!;
    const start = Number(cpp.id.split(':')[2]);
    const changed: CashFlowInput = {
      ...couple, members: couple.members!.map((m) => (m.id === 'a' ? { ...m, cppStartAge: start } : m)),
    };
    const estate = (input: CashFlowInput) =>
      afterTaxEstateOf(runCashFlowProjection(input).at(-1), input) / Math.pow(1.021, 42);
    expect(cpp.outcome.afterTaxEstate).toBeCloseTo(estate(changed), -1);
    expect(plan.afterTaxEstate).toBeCloseTo(estate(couple), -1);
    expect(cpp.difference.afterTaxEstate).toBe(cpp.outcome.afterTaxEstate - plan.afterTaxEstate);
    expect(cpp.years.at(-1)!.age).toBe(92);
  });

  it('lists the best move first and leaves out moves that do not help', () => {
    const { moves } = findNextMoves({ ...couple, liabilities: [debt] }, room);
    const gains = moves.map((m) => m.difference.afterTaxEstate);
    expect(gains).toEqual([...gains].sort((x, y) => y - x));
    expect(Math.min(...gains)).toBeGreaterThanOrEqual(1_000);
    expect(new Set(moves.map((m) => m.id.slice(0, m.id.lastIndexOf(':')))).size).toBe(moves.length);
  });

  it('puts paying for all the spending ahead of the estate', () => {
    const { plan, moves } = findNextMoves({ ...couple, annualExpenses: 160_000 });
    expect(plan.firstShortfallAge).not.toBeNull();
    expect(plan.unpaidSpending).toBeGreaterThan(0);
    const unpaid = moves.map((m) => m.difference.unpaidSpending);
    expect(unpaid[0]).toBeLessThan(0);
    expect(unpaid[0]).toBe(Math.min(...unpaid));
  });

  it('measures the rest on top of accepted moves, so overlapping gains are not counted twice', () => {
    const alone = findNextMoves(couple);
    const first = move(alone.moves, 'cpp:a')!;
    const next = findNextMoves(couple, { accepted: [first.id] });
    expect(next.accepted).toEqual([{ id: first.id, title: first.title, difference: first.difference }]);
    expect(next.current).toEqual(first.outcome);
    expect(next.plan).toEqual(alone.plan);
    expect(next.currentYears).toEqual(first.years);
    const after = move(next.moves, 'cpp:b');
    if (after) expect(after.outcome.afterTaxEstate).toBe(next.current.afterTaxEstate + after.difference.afterTaxEstate);
  });

  it('replaces an earlier choice for the same thing', () => {
    const { accepted } = findNextMoves(couple, { accepted: ['cpp:a:70', 'oas:b:67', 'cpp:a:68'] });
    expect(accepted.map((a) => a.id)).toEqual(['oas:b:67', 'cpp:a:68']);
  });

  it('refuses an accepted move that means nothing for the household', () => {
    for (const id of ['cpp:nobody:70', 'cpp:c:70', 'cpp:a:71', 'nonsense', 'constructor:a:1', 'debt:0:now', 'order:household:custom']) {
      expect(() => findNextMoves(couple, { accepted: [id] }), id).toThrow(UnknownMoveError);
    }
  });

  it('offers to pay off a debt that costs more than savings earn, from cash and investments', () => {
    const { moves } = findNextMoves({ ...couple, liabilities: [debt] });
    const payoff = move(moves, 'debt:0')!;
    expect(payoff.title).toBe('Pay off Line of credit this year');
    expect(payoff.difference.debtInterest).toBeLessThan(0);
    expect(findNextMoves({ ...couple, liabilities: [debt] }, { accepted: [payoff.id] }).moves.some((m) => m.id === payoff.id)).toBe(false);
  });

  it('hides a debt payoff the household cannot afford and says why', () => {
    const { moves, outOfReach } = findNextMoves({ ...couple, liabilities: [{ ...debt, balance: 900_000, annualPayment: 90_000 }] });
    expect(move(moves, 'debt')).toBeUndefined();
    expect(outOfReach[0].title).toContain('Line of credit');
    expect(outOfReach[0].reason).toContain('$900,000');
  });

  it('fills TFSA room from spare cash first, then taxed savings, and only with room recorded', () => {
    expect(kinds(findNextMoves(couple).moves)).not.toContain('tfsa');
    const tfsa = move(findNextMoves(couple, room).moves, 'tfsa')!;
    // $52,500 is spare after keeping half a year of spending in the bank.
    expect(tfsa.title).toBe('Move $70,000 into TFSAs');
    expect(tfsa.detail).toContain('$52,500 of spare cash and $17,500 of non-registered savings');
    expect(tfsa.detail).toMatch(/after about \$[\d,]+ of tax on the gain/);
    const again = findNextMoves(couple, { ...room, accepted: [tfsa.id] }).moves;
    expect(kinds(again)).not.toContain('tfsa');
  });

  it('counts this year\'s planned TFSA contribution against the room', () => {
    const tfsa = move(findNextMoves({ ...couple, tfsaContribution: 14_000 }, room).moves, 'tfsa')!;
    expect(tfsa.title).toBe('Move $56,000 into TFSAs');
  });

  it('marks working longer and spending less as changes to how they live', () => {
    const { moves } = findNextMoves(couple);
    for (const m of moves) expect(m.lifestyle, m.id).toBe(/^(work|spend):/.test(m.id));
    expect(move(moves, 'work:a')!.id).toBe('work:a:61');
    // No pay, no extra year of it: the child is never offered one.
    expect(move(moves, 'work:c')).toBeUndefined();
  });

  it('moves pay and a retirement pension along with a later retirement', () => {
    const { currentYears } = findNextMoves(couple, { accepted: ['work:b:61'] });
    const base = findNextMoves(couple).currentYears;
    const incomeAt = (years: typeof base, age: number) => years.find((y) => y.age === age)!.income;
    // Sam is 60 when Alex is 62: a year of $70,000 pay in place of the $12,000 pension.
    expect(incomeAt(currentYears, 61)).toBe(incomeAt(base, 61));
    expect(incomeAt(currentYears, 62)).toBeGreaterThan(incomeAt(base, 62));
    expect(incomeAt(currentYears, 58)).toBe(incomeAt(base, 58));
  });

  it('steps spending down from the stored plan, keeping its phases', () => {
    const phased: CashFlowInput = { ...couple, spendingPhases: [{ fromAge: 60, factor: 1 }, { fromAge: 80, factor: 0.8 }] };
    const spendAt = (accepted: string[], age: number) =>
      findNextMoves(phased, { accepted }).currentYears.find((y) => y.age === age)!.spending;
    expect(spendAt(['spend:household:90'], 70) / spendAt([], 70)).toBeCloseTo(0.9, 3);
    expect(spendAt(['spend:household:90'], 85) / spendAt([], 85)).toBeCloseTo(0.9, 3);
    expect(spendAt(['spend:household:90'], 55)).toBe(spendAt([], 55));
    expect(move(findNextMoves(phased, { accepted: ['spend:household:95'] }).moves, 'spend')!.id).toBe('spend:household:90');
  });

  it('checks each move against lower returns and a longer life', () => {
    // At a 5% return, a 5.5% debt is worth paying off; with lower returns, more so.
    const payoff = move(findNextMoves({ ...couple, liabilities: [{ ...debt, interestRate: 0.055 }] }).moves, 'debt')!;
    expect(payoff.stillHelps).toEqual({ lowerReturns: true, longerLife: true });
    const invest = move(findNextMoves({ ...couple, cashBalance: 300_000, nominalReturnRate: 0.034 }).moves, 'cash');
    if (invest) expect(invest.stillHelps.lowerReturns).toBe(false);
  });

  it('does not move a pension that has started, and works for a plan with no member ages', () => {
    const retired: CashFlowInput = {
      ...couple, currentAge: 66, retirementAge: 60, memberIncomeSources: [],
      members: [{ id: 'a', name: 'Alex', province: 'ON', currentAge: 66, cppMonthlyAt65: 1_200 }],
    };
    expect([...kinds(findNextMoves(retired).moves)].filter((k) => k === 'cpp' || k === 'oas' || k === 'work')).toEqual([]);
    const single: CashFlowInput = { ...couple, members: undefined, memberIncomeSources: undefined, employmentIncome: 120_000 };
    const { accepted } = findNextMoves(single, { accepted: ['cpp:household:70'] });
    expect(accepted[0].title).toBe('Start CPP at 70');
  });
});
