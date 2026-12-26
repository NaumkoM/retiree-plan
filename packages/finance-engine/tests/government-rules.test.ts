import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  calculateProvincialTax,
  calculateTotalTax,
  federalBasicPersonalAmount,
  ontarioHealthPremium
} from '../src/tax/canadian-tax.js';
import { calculatePayrollContributions } from '../src/tax/payroll.js';
import { resolveTfsaAnnualLimit } from '../src/contributions/contribution-room.js';
import { getRRIFMinRate, runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { taxMembersWithPensionSplitting } from '../src/projection/household-tax.js';
import { runMonteCarloSimulation } from '../src/simulation/monte-carlo.js';

describe('Ontario tax', () => {
  // KPMG and taxtips.ca, combined federal and Ontario marginal rates for 2026.
  it.each([
    [30_000, 0.1905], [56_000, 0.2315], [80_000, 0.2965], [100_000, 0.3148], [109_000, 0.3389],
    [113_000, 0.3791], [130_000, 0.4341], [160_000, 0.4497], [300_000, 0.5353],
  ])('has the published combined marginal rate at %i', (income, rate) => {
    expect(calculateTotalTax(income, 'ON').marginalRate).toBeCloseTo(rate, 3);
  });

  it('adds the surtax where the published tables start it', () => {
    const step = (income: number) => calculateProvincialTax(income + 1, 'ON') - calculateProvincialTax(income, 'ON');
    expect(step(94_800)).toBeCloseTo(0.0915, 4);
    expect(step(95_000)).toBeCloseTo(0.0915 * 1.2, 4);
    expect(step(111_700)).toBeCloseTo(0.1116 * 1.2, 4);
    expect(step(111_900)).toBeCloseTo(0.1116 * 1.56, 4);
  });

  it.each([
    [20_000, 0], [22_000, 120], [25_000, 300], [36_000, 300], [38_500, 450], [48_300, 525],
    [60_000, 600], [72_600, 750], [200_000, 750], [250_000, 900],
  ])('charges the health premium at %i', (income, premium) => {
    expect(ontarioHealthPremium(income)).toBeCloseTo(premium, 2);
  });

  it('charges the health premium in Ontario only, on income that is not indexed', () => {
    const on = calculateTotalTax(60_000, 'ON');
    expect(on.provincialTax).toBeCloseTo(calculateProvincialTax(60_000, 'ON') + 600, 2);
    const bc = calculateTotalTax(60_000, 'BC');
    expect(bc.provincialTax).toBeCloseTo(calculateProvincialTax(60_000, 'BC'), 2);
    const doubled = calculateTotalTax(120_000, 'ON', 2);
    expect(doubled.provincialTax).toBeCloseTo(calculateProvincialTax(60_000, 'ON') * 2 + 750, 1);
  });
});

describe('federal rules', () => {
  it('lowers the basic personal amount across the second-highest bracket', () => {
    expect(federalBasicPersonalAmount(181_440)).toBe(16_452);
    expect(federalBasicPersonalAmount((181_440 + 258_482) / 2)).toBeCloseTo((16_452 + 14_829) / 2, 6);
    expect(federalBasicPersonalAmount(400_000)).toBe(14_829);
  });

  it('gives Quebec residents the 16.5% abatement', () => {
    expect(calculateTotalTax(90_000, 'QC').federalTax).toBeCloseTo(
      calculateTotalTax(90_000, 'BC').federalTax * 0.835, 1);
  });

  it('keeps announced TFSA limits and grows later ones in $500 steps', () => {
    expect(resolveTfsaAnnualLimit(2026, 0.02)).toBe(7_000);
    expect(resolveTfsaAnnualLimit(2027, 0.02)).toBe(7_500);
    expect(resolveTfsaAnnualLimit(2037, 0.02)).toBe(9_000);
    expect(resolveTfsaAnnualLimit(2037)).toBe(7_500);
  });
});

describe('CPP and EI on pay', () => {
  it('reaches the published 2026 maximums', () => {
    const p = calculatePayrollContributions({ employment: 150_000, selfEmployment: 0, paysCpp: true });
    expect(p.total).toBeCloseTo(4_230.45 + 416 + 1_123.07, 2);
    expect(p.deduction).toBeCloseTo(711 + 416, 2);
    expect(p.employmentAmount).toBe(1_501);
  });

  it('charges the self-employed both halves of CPP and no EI', () => {
    const p = calculatePayrollContributions({ employment: 0, selfEmployment: 150_000, paysCpp: true });
    expect(p.total).toBeCloseTo((4_230.45 + 416) * 2, 2);
    expect(p.employmentAmount).toBe(0);
  });

  it('charges only EI once CPP contributions stop', () => {
    const p = calculatePayrollContributions({ employment: 50_000, selfEmployment: 0, paysCpp: false });
    expect(p.total).toBeCloseTo(815, 2);
    expect(p.deduction).toBe(0);
  });
});

describe('projection rules', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  const base: CashFlowInput = {
    currentAge: 60, endAge: 90, province: 'ON', employmentIncome: 0, retirementAge: 60,
    annualExpenses: 60_000, inflationRate: 0, nominalReturnRate: 0.05, cppStartAge: 65, oasStartAge: 65,
    rrspBalance: 0, tfsaBalance: 0, nonRegBalance: 0,
  };
  const at = (rows: ReturnType<typeof runCashFlowProjection>, age: number) => rows.find((y) => y.age === age)!;

  it('takes CPP and EI off pay, once per earner', () => {
    const member = (id: string) => ({ id, name: id, province: 'ON' as const, currentAge: 45 });
    const row = runCashFlowProjection({
      ...base, currentAge: 45, retirementAge: 65,
      members: [member('a'), member('b')],
      memberIncomeSources: ['a', 'b'].map((memberId) => ({ memberId, type: 'Employment', annualAmount: 100_000 })),
    })[0];
    expect(row.payrollContributions).toBeCloseTo((4_230.45 + 416 + 1_123.07) * 2, 1);
    expect(row.netIncome).toBeCloseTo(row.totalIncome - row.totalTax - row.payrollContributions!, 1);
    // The enhanced part is deducted and the rest credited, so tax is lower than on the full pay.
    expect(row.totalTax).toBeLessThan(calculateTotalTax(100_000, 'ON').totalTax * 2 - 2_000);
  });

  it('takes nothing off a pension', () => {
    const row = runCashFlowProjection({ ...base, incomeSources: [{ type: 'Pension', annualAmount: 80_000 }] })[0];
    expect(row.payrollContributions).toBe(0);
  });

  it('pays OAS 10% more from 75 and brings published amounts to the current year', () => {
    const rows = runCashFlowProjection(base);
    expect(at(rows, 74).oasIncome).toBeCloseTo(9_150, 0);
    expect(at(rows, 75).oasIncome).toBeCloseTo(9_150 * 1.1, 0);
    vi.setSystemTime(new Date('2030-06-01T12:00:00Z'));
    const later = runCashFlowProjection({ ...base, currentAge: 65, retirementAge: 65, inflationRate: 0.02 })[0];
    expect(later.oasIncome).toBeCloseTo(9_150 * 1.02 ** 3, 0);
    // The latest CPP amount is still 2026's, so it is carried forward one year more.
    expect(later.cppIncome).toBeCloseTo(18_091.8 * 1.02 ** 4, 0);
  });

  it('counts OAS itself in the income that claws it back', () => {
    const [p] = taxMembersWithPensionSplitting([{
      id: 'a', province: 'ON', age: 70, adult: true, incomeBeforeOas: 95_323, eligiblePension: 0,
      oasGross: 9_150, oasStartAge: 65,
    }], 1);
    expect(p.oasClawback).toBeCloseTo(9_150 * 0.15, 1);
    const [household] = runCashFlowProjection({
      ...base, currentAge: 66, retirementAge: 60, cppStartAge: 70,
      incomeSources: [{ type: 'Pension', annualAmount: 95_323 }],
    });
    expect(household.oasClawback).toBeCloseTo(9_150 * 0.15, 1);
  });

  it('sets the RRIF minimum on the opening balance, by age, from an early conversion', () => {
    expect(getRRIFMinRate(65)).toBeCloseTo(0.04, 6);
    expect(getRRIFMinRate(71)).toBeCloseTo(0.0528, 6);
    const rows = runCashFlowProjection({ ...base, currentAge: 65, rrspBalance: 500_000, rrifConversionAge: 65, annualExpenses: 0 });
    expect(rows[0].rrifMinimum).toBeCloseTo(500_000 * 0.04, 2);
    expect(rows[1].rrifMinimum).toBeCloseTo(rows[0].rrspBalance / 24, 0);
  });

  it("applies each person's own age to their part of the RRIF minimum", () => {
    const row = runCashFlowProjection({
      ...base, currentAge: 72, rrspBalance: 1_000_000, annualExpenses: 0,
      members: [
        { id: 'a', name: 'a', province: 'ON', currentAge: 72 },
        { id: 'b', name: 'b', province: 'ON', currentAge: 66 },
      ],
      memberTypeShareTimeline: ['a', 'b'].map((memberId, i) => ({
        effectiveYear: 2020, memberId, rrspShare: i === 0 ? 0.25 : 0.75, tfsaShare: 0.5, nonRegShare: 0.5, cashShare: 0.5,
      })),
    })[0];
    expect(row.rrifMinimum).toBeCloseTo(250_000 * 0.054, 2);
  });

  it('leaves room under the clawback threshold for a pension before drawing the RRSP', () => {
    const row = runCashFlowProjection({
      ...base, currentAge: 66, cppStartAge: 70, oasStartAge: 65, annualExpenses: 100_000,
      rrspBalance: 500_000, tfsaBalance: 500_000,
      incomeSources: [{ type: 'Pension', annualAmount: 80_000 }],
    })[0];
    expect(row.rrspWithdrawal).toBeCloseTo(95_323 - 80_000 - 9_150, 0);
    expect(row.tfsaWithdrawal).toBeGreaterThan(0);
    expect(row.oasClawback).toBeCloseTo(0, 1);
  });

  it('raises contributions with inflation while working', () => {
    const rows = runCashFlowProjection({
      ...base, currentAge: 40, retirementAge: 65, inflationRate: 0.02, employmentIncome: 150_000,
      rrspContribution: 10_000, tfsaContribution: 7_000,
    });
    expect(rows[10].rrspContributionYear).toBeCloseTo(10_000 * 1.02 ** 10, 1);
    expect(rows[10].tfsaContributionYear).toBeCloseTo(7_000 * 1.02 ** 10, 1);
    expect(at(rows, 65).rrspContributionYear).toBe(0);
  });

  it("charges the tax drag on the non-registered account's own growth", () => {
    const row = runCashFlowProjection({
      ...base, annualExpenses: 0, nonRegBalance: 100_000, nonRegReturnRate: 0.03, nonRegTaxDragRate: 0.25,
    })[0];
    expect(row.nonRegTaxDrag).toBeCloseTo(100_000 * 0.03 * 0.25, 2);
  });

  it('moves accounts that have their own rate in simulated years', () => {
    const own = { ...base, annualExpenses: 0, endAge: 60, tfsaBalance: 100_000, tfsaReturnRate: 0.03 };
    // The plan expects 5%; a -15% year is 20 points worse, for this account too.
    expect(runCashFlowProjection({ ...own, yearlyReturnRates: [-0.15] })[0].tfsaBalance).toBeCloseTo(83_000, 2);
    const spread = runMonteCarloSimulation({ ...own, endAge: 70, trials: 200, seed: 1 }).distributionByYear.at(-1)!;
    expect(spread.p95).toBeGreaterThan(spread.p5 * 1.5);
  });

  it('centres simulated years on the glide path', () => {
    const input = {
      ...base, annualExpenses: 0, endAge: 80, tfsaBalance: 100_000, cppStartAge: 95, oasStartAge: 95,
      glidePathSteps: [{ age: 60, returnRate: 0.01 }],
    };
    const mc = runMonteCarloSimulation({ ...input, trials: 5, stdDevReturn: 0, seed: 1 });
    expect(mc.distributionByYear.at(-1)!.median).toBeCloseTo(runCashFlowProjection(input).at(-1)!.totalNetWorth, 0);
  });
});
