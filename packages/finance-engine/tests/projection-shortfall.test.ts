import { describe, it, expect } from 'vitest';
import {
  firstShortfallYearIndex,
  incomeSourceEndAge,
  runCashFlowProjection,
} from '../src/projection/cash-flow.js';
import { runMonteCarloSimulation } from '../src/simulation/monte-carlo.js';
import { runHistoricalBootstrapSimulation } from '../src/simulation/historical-bootstrap.js';

// A retiree living only off savings: no work income, CPP and OAS later.
const retiree = {
  currentAge: 60,
  endAge: 90,
  province: 'ON' as const,
  employmentIncome: 0,
  retirementAge: 60,
  annualExpenses: 60_000,
  inflationRate: 0.02,
  nominalReturnRate: 0.05,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 900_000,
  tfsaBalance: 0,
  nonRegBalance: 0,
};

describe('Tax on withdrawals is paid from savings', () => {
  it('draws enough from the RRSP to cover spending and the tax on the withdrawal', () => {
    const [first] = runCashFlowProjection(retiree);
    expect(first.totalTax).toBeGreaterThan(0);
    // Withdrawals cover spending plus tax, so nothing is left unpaid.
    expect(first.netCashFlow).toBeGreaterThanOrEqual(-1);
    expect(first.netCashFlow).toBeLessThan(1);
    expect(first.rrspWithdrawal).toBeGreaterThan(first.expenses);
    expect(first.rrspWithdrawal - first.totalTax).toBeCloseTo(first.expenses, 0);
  });

  it('leaves no unpaid tax in any year while savings remain', () => {
    const years = runCashFlowProjection(retiree);
    for (const y of years) {
      if (y.totalNetWorth > 1_000) expect(y.netCashFlow).toBeGreaterThanOrEqual(-1);
    }
  });

  it('runs savings down sooner than a projection that ignores the tax would', () => {
    const years = runCashFlowProjection(retiree);
    const untaxedSpend = years.reduce((s, y) => s + y.expenses, 0);
    const drawn = years.reduce(
      (s, y) => s + y.rrspWithdrawal + y.tfsaWithdrawal + y.nonRegWithdrawal + y.cashWithdrawal,
      0,
    );
    // CPP and OAS cover part of spending, but every year's tax comes out of savings too.
    expect(drawn).toBeGreaterThan(untaxedSpend * 0.5);
    expect(years[years.length - 1].totalTax).toBeGreaterThan(0);
  });

  it('shows the year savings run short as a negative net cash flow', () => {
    const years = runCashFlowProjection({ ...retiree, rrspBalance: 300_000 });
    const idx = firstShortfallYearIndex(years);
    expect(idx).toBeGreaterThan(0);
    expect(years[idx].netCashFlow).toBeLessThan(-1);
    expect(years[idx].totalNetWorth).toBeLessThan(years[idx].expenses);
    // Savings never go below zero; running short is the signal.
    for (const y of years) expect(y.totalNetWorth).toBeGreaterThanOrEqual(0);
  });

  it('draws from TFSA and non-registered accounts with their own tax treatment', () => {
    const [first] = runCashFlowProjection({
      ...retiree,
      rrspBalance: 0,
      tfsaBalance: 200_000,
      nonRegBalance: 400_000,
      nonRegInitialAcb: 200_000,
    });
    expect(first.netCashFlow).toBeGreaterThanOrEqual(-1);
    expect(first.netCashFlow).toBeLessThan(1);
  });

  it('keeps per-member tax in step with the household total', () => {
    const [first] = runCashFlowProjection({
      ...retiree,
      members: [
        { id: 'a', name: 'A', province: 'ON' as const },
        { id: 'b', name: 'B', province: 'ON' as const },
      ],
    });
    const memberTax = (first.memberBreakdown ?? []).reduce((s, m) => s + m.tax, 0);
    expect(first.totalTax).toBeCloseTo(memberTax, 1);
    expect(first.netCashFlow).toBeGreaterThanOrEqual(-1);
  });
});

describe('Monte Carlo success rate', () => {
  const mc = { trials: 200, seed: 7, stdDevReturn: 0.12 };

  it('counts a trial as failed when savings cannot cover a retirement year', () => {
    const result = runMonteCarloSimulation({ ...retiree, ...mc, rrspBalance: 400_000 });
    expect(result.successRate).toBeLessThan(0.5);
  });

  it('stays at or near 100% for a plan with plenty of savings', () => {
    const result = runMonteCarloSimulation({ ...retiree, ...mc, rrspBalance: 5_000_000 });
    expect(result.successRate).toBeGreaterThan(0.95);
  });

  it('falls as savings fall', () => {
    const rich = runMonteCarloSimulation({ ...retiree, ...mc, rrspBalance: 1_400_000 });
    const poor = runMonteCarloSimulation({ ...retiree, ...mc, rrspBalance: 800_000 });
    expect(poor.successRate).toBeLessThan(rich.successRate);
    expect(rich.successRate).toBeLessThan(1);
  });

  it('pays a gap before retirement from savings and does not call it a failure', () => {
    const years = runCashFlowProjection({
      ...retiree,
      currentAge: 50,
      retirementAge: 60,
      employmentIncome: 10_000,
      rrspBalance: 3_000_000,
    });
    expect(years.some((y) => y.age < 60 && y.rrspWithdrawal > 0)).toBe(true);
    expect(years.every((y) => y.netCashFlow >= -1)).toBe(true);
    expect(firstShortfallYearIndex(years)).toBe(-1);
  });

  it('historical bootstrap uses the same test and sorts the failures', () => {
    const result = runHistoricalBootstrapSimulation({
      ...retiree,
      rrspBalance: 400_000,
      historicalReturns: [0.08, -0.1, 0.12, 0.03, 0.15, -0.2, 0.06],
      trials: 100,
      seed: 3,
    });
    expect(result.successRate).toBeLessThan(50);
    const o = result.outcomeCategories;
    const failed = o.almostMadeIt.count + o.failedInTheMiddle.count;
    expect(failed).toBe(100 - Math.round(result.successRate));
    expect(failed + o.barelyMadeIt.count + o.comfortable.count + o.largeSurplus.count).toBe(100);
  });
});

describe('Income with no end age', () => {
  it('stops work income the year before retirement', () => {
    expect(incomeSourceEndAge({ type: 'Employment' }, 62, 90)).toBe(61);
    expect(incomeSourceEndAge({ type: 'Self-Employment' }, 62, 90)).toBe(61);
    expect(incomeSourceEndAge({ type: 'SELF_EMPLOYMENT' }, 62, 90)).toBe(61);
    expect(incomeSourceEndAge({ type: 'employment' }, 62, 90)).toBe(61);
  });

  it('keeps a source with no type on the old rule', () => {
    expect(incomeSourceEndAge({}, 62, 90)).toBe(61);
  });

  it('keeps pensions and other income going to the end of the plan', () => {
    for (const type of ['Pension', 'Rental', 'Investment', 'RRSP/RRIF', 'Other']) {
      expect(incomeSourceEndAge({ type }, 62, 90)).toBe(90);
    }
  });

  it('always uses an end age that is given', () => {
    expect(incomeSourceEndAge({ type: 'Pension', endAge: 75 }, 62, 90)).toBe(75);
    expect(incomeSourceEndAge({ type: 'Employment', endAge: 64 }, 62, 90)).toBe(64);
  });

  it('pays a pension that starts at 60 through retirement', () => {
    const years = runCashFlowProjection({
      ...retiree,
      currentAge: 55,
      retirementAge: 58,
      incomeSources: [
        { type: 'Employment', annualAmount: 90_000 },
        { type: 'Pension', annualAmount: 20_000, startAge: 60 },
      ],
      memberIncomeSources: [
        { memberId: 'a', type: 'Employment', annualAmount: 90_000 },
        { memberId: 'a', type: 'Pension', annualAmount: 20_000, startAge: 60 },
      ],
      members: [{ id: 'a', name: 'A', province: 'ON' as const }],
    });
    const at = (age: number) => years.find((y) => y.age === age)!;
    expect(at(57).employmentIncome).toBeGreaterThan(90_000);
    expect(at(59).employmentIncome).toBe(0);
    expect(at(60).employmentIncome).toBeGreaterThan(20_000);
    expect(at(90).employmentIncome).toBeGreaterThan(20_000);
    expect(at(90).memberBreakdown?.[0].income ?? 0).toBeGreaterThan(20_000);
  });
});
