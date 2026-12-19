import { describe, it, expect } from 'vitest';
import {
  firstShortfallYearIndex,
  runCashFlowProjection,
  stepLiabilities,
  type LiabilityEntry,
} from '../src/projection/cash-flow.js';
import { runMonteCarloSimulation } from '../src/simulation/monte-carlo.js';

// A working couple with savings, a salary and ordinary spending.
const household = {
  currentAge: 45,
  endAge: 90,
  province: 'ON' as const,
  employmentIncome: 150_000,
  retirementAge: 65,
  annualExpenses: 70_000,
  inflationRate: 0.02,
  nominalReturnRate: 0.05,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 400_000,
  tfsaBalance: 100_000,
  nonRegBalance: 600_000,
};

const mortgage: LiabilityEntry = {
  name: 'Mortgage',
  balance: 300_000,
  interestRate: 0.05,
  annualPayment: 24_000,
};

const investmentLoan: LiabilityEntry = {
  name: 'Investment loan',
  balance: 500_000,
  interestRate: 0.06,
  interestDeductible: true,
  payoffAge: 65,
};

describe('stepLiabilities', () => {
  it('adds interest and takes off the payment', () => {
    const balances = [300_000];
    const y = stepLiabilities([mortgage], balances, 45, []);
    expect(y.interest).toBeCloseTo(15_000, 2);
    expect(y.payments).toBeCloseTo(24_000, 2);
    expect(balances[0]).toBeCloseTo(291_000, 2);
    expect(y.balance).toBeCloseTo(291_000, 2);
    expect(y.deductibleInterest).toBe(0);
  });

  it('pays only interest on an interest-only loan until the payoff age', () => {
    const balances = [500_000];
    const y = stepLiabilities([investmentLoan], balances, 50, []);
    expect(y.payments).toBeCloseTo(30_000, 2);
    expect(y.deductibleInterest).toBeCloseTo(30_000, 2);
    expect(balances[0]).toBeCloseTo(500_000, 2);
  });

  it('repays the whole balance in the payoff year', () => {
    const balances = [500_000];
    const y = stepLiabilities([investmentLoan], balances, 65, []);
    expect(y.payments).toBeCloseTo(530_000, 2);
    expect(balances[0]).toBe(0);
  });

  it('never pays more than is owed', () => {
    const balances = [10_000];
    const y = stepLiabilities([mortgage], balances, 45, []);
    expect(y.payments).toBeCloseTo(10_500, 2);
    expect(balances[0]).toBe(0);
    const next = stepLiabilities([mortgage], balances, 46, []);
    expect(next.payments).toBe(0);
  });

  it('gives deductible interest to the named member, or splits it evenly', () => {
    const named = stepLiabilities([{ ...investmentLoan, memberId: 'a' }], [500_000], 50, ['a', 'b']);
    expect(named.deductibleByMember.a).toBeCloseTo(30_000, 2);
    expect(named.deductibleByMember.b).toBe(0);
    const shared = stepLiabilities([investmentLoan], [500_000], 50, ['a', 'b']);
    expect(shared.deductibleByMember.a).toBeCloseTo(15_000, 2);
    expect(shared.deductibleByMember.b).toBeCloseTo(15_000, 2);
  });
});

describe('Debts in the projection', () => {
  it('changes nothing when there are no debts', () => {
    const without = runCashFlowProjection(household);
    const empty = runCashFlowProjection({ ...household, liabilities: [] });
    expect(empty.map((y) => y.totalNetWorth)).toEqual(without.map((y) => y.totalNetWorth));
    expect(without[0].liabilityBalance).toBe(0);
    expect(without[0].debtPayments).toBe(0);
  });

  it('counts payments as spending and takes the balance off net worth', () => {
    const [first] = runCashFlowProjection({ ...household, liabilities: [mortgage] });
    const [base] = runCashFlowProjection(household);
    expect(first.debtPayments).toBeCloseTo(24_000, 0);
    expect(first.livingExpenses).toBeCloseTo(base.expenses, 0);
    expect(first.expenses).toBeCloseTo(base.expenses + 24_000, 0);
    expect(first.liabilityBalance).toBeCloseTo(291_000, 0);
    const assets = first.rrspBalance + first.tfsaBalance + first.nonRegBalance + (first.cashBalance ?? 0);
    expect(first.totalNetWorth).toBeCloseTo(assets - 291_000, 0);
  });

  it('pays the mortgage off and then stops paying', () => {
    const years = runCashFlowProjection({ ...household, liabilities: [mortgage] });
    const paidOff = years.findIndex((y) => (y.liabilityBalance ?? 0) === 0);
    expect(paidOff).toBeGreaterThan(10);
    expect(paidOff).toBeLessThan(25);
    expect(years[paidOff + 1].debtPayments).toBe(0);
  });

  it('leaves the household poorer at the end than with no debt', () => {
    const base = runCashFlowProjection(household);
    const withDebt = runCashFlowProjection({ ...household, liabilities: [mortgage, investmentLoan] });
    expect(withDebt[withDebt.length - 1].totalNetWorth).toBeLessThan(base[base.length - 1].totalNetWorth);
  });

  it('lowers tax when the interest is deductible', () => {
    const deductible = runCashFlowProjection({ ...household, liabilities: [investmentLoan] });
    const notDeductible = runCashFlowProjection({
      ...household,
      liabilities: [{ ...investmentLoan, interestDeductible: false }],
    });
    expect(deductible[0].totalTax).toBeLessThan(notDeductible[0].totalTax);
    expect(deductible[0].debtPayments).toBeCloseTo(notDeductible[0].debtPayments ?? 0, 2);
  });

  it('lowers each member\'s tax by their share of deductible interest', () => {
    const members = [
      { id: 'a', name: 'A', province: 'ON' as const },
      { id: 'b', name: 'B', province: 'ON' as const },
    ];
    const memberIncomeSources = [
      { memberId: 'a', annualAmount: 100_000, type: 'Employment' },
      { memberId: 'b', annualAmount: 50_000, type: 'Employment' },
    ];
    const base = { ...household, members, memberIncomeSources, incomeSources: memberIncomeSources };
    const toA = runCashFlowProjection({ ...base, liabilities: [{ ...investmentLoan, memberId: 'a' }] });
    const none = runCashFlowProjection({ ...base, liabilities: [{ ...investmentLoan, interestDeductible: false }] });
    const taxA = (yrs: typeof toA) => yrs[0].memberBreakdown!.find((m) => m.memberId === 'a')!.tax;
    const taxB = (yrs: typeof toA) => yrs[0].memberBreakdown!.find((m) => m.memberId === 'b')!.tax;
    expect(taxA(toA)).toBeLessThan(taxA(none));
    expect(taxB(toA)).toBeCloseTo(taxB(none), 2);
  });

  it('draws the payoff from savings when it falls in retirement', () => {
    const retiree = {
      ...household,
      currentAge: 64,
      employmentIncome: 0,
      liabilities: [{ ...investmentLoan, payoffAge: 66 }],
    };
    const years = runCashFlowProjection(retiree);
    const payoff = years.find((y) => y.age === 66)!;
    expect(payoff.debtPayments).toBeGreaterThan(500_000);
    expect(payoff.liabilityBalance).toBe(0);
    expect(payoff.netCashFlow).toBeGreaterThan(-1);
  });

  it('does not call a mortgaged household short just because net worth is below zero', () => {
    const young = {
      ...household,
      currentAge: 30,
      rrspBalance: 20_000,
      tfsaBalance: 0,
      nonRegBalance: 0,
      liabilities: [{ ...mortgage, balance: 600_000, annualPayment: 40_000 }],
    };
    const years = runCashFlowProjection(young);
    expect(years[0].totalNetWorth).toBeLessThan(0);
    const idx = firstShortfallYearIndex(years, young.retirementAge);
    expect(idx === -1 || years[idx].age >= young.retirementAge).toBe(true);
  });

  it('lowers the Monte Carlo success rate', () => {
    const tight = { ...household, annualExpenses: 85_000, trials: 300, stdDevReturn: 0.12, seed: 7 };
    const without = runMonteCarloSimulation(tight);
    const withDebt = runMonteCarloSimulation({ ...tight, liabilities: [investmentLoan, mortgage] });
    expect(withDebt.successRate).toBeLessThan(without.successRate);
  });
});
