import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateTotalTax, ontarioHealthPremium, TAX_TABLE_YEAR } from '../src/tax/canadian-tax.js';
import {
  runCashFlowProjection,
  taxMembersWithPensionSplitting,
} from '../src/projection/cash-flow.js';

// A worker on a steady real salary, so the only thing that moves the tax
// from year to year is inflation.
const worker = {
  currentAge: 40,
  endAge: 60,
  province: 'ON' as const,
  employmentIncome: 120_000,
  retirementAge: 65,
  annualExpenses: 60_000,
  inflationRate: 0.03,
  nominalReturnRate: 0.05,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 0,
  tfsaBalance: 0,
  nonRegBalance: 0,
};

describe('calculateTotalTax indexing', () => {
  it('is unchanged with no index factor or a factor of 1', () => {
    const plain = calculateTotalTax(85_000, 'ON');
    expect(calculateTotalTax(85_000, 'ON', 1)).toEqual(plain);
  });

  it('taxes inflated income the same in real terms when the tables are indexed', () => {
    for (const province of ['ON', 'BC', 'AB', 'QC'] as const) {
      const base = calculateTotalTax(85_000, province);
      const later = calculateTotalTax(85_000 * 1.5, province, 1.5);
      // Ontario's health premium is the one amount that is not indexed.
      const premium = (income: number) => (province === 'ON' ? ontarioHealthPremium(income) : 0);
      expect(later.totalTax - premium(85_000 * 1.5)).toBeCloseTo((base.totalTax - premium(85_000)) * 1.5, 1);
      expect(later.federalTax).toBeCloseTo(base.federalTax * 1.5, 1);
      expect(later.marginalRate).toBeCloseTo(base.marginalRate, 4);
    }
  });

  it('raises the basic personal amount, so low incomes stay tax-free', () => {
    // About $16K is tax-free in the tables; doubled tables cover about $32K.
    expect(calculateTotalTax(30_000, 'ON').totalTax).toBeGreaterThan(0);
    expect(calculateTotalTax(30_000, 'ON', 2).totalTax).toBeLessThan(calculateTotalTax(30_000, 'ON').totalTax);
    expect(calculateTotalTax(20_000, 'ON', 2).totalTax).toBe(0);
  });

  it('ignores a factor that is not a positive number', () => {
    const plain = calculateTotalTax(85_000, 'ON');
    expect(calculateTotalTax(85_000, 'ON', 0)).toEqual(plain);
    expect(calculateTotalTax(85_000, 'ON', -2)).toEqual(plain);
    expect(calculateTotalTax(85_000, 'ON', Number.NaN)).toEqual(plain);
  });
});

describe('projection with indexed tax brackets', () => {
  afterEach(() => vi.useRealTimers());

  describe('when the plan starts in the tables year', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(`${TAX_TABLE_YEAR}-06-01T12:00:00Z`));
    });

    it('keeps tax on a steady real salary steady in real terms', () => {
      const years = runCashFlowProjection(worker);
      const beforePremium = (i: number) => years[i].totalTax - ontarioHealthPremium(years[i].employmentIncome);
      const first = beforePremium(0);
      const later = beforePremium(15) / Math.pow(1.03, 15);
      expect(first).toBeGreaterThan(0);
      expect(later).toBeCloseTo(first, 0);
    });

    it('matches the tables in the first year', () => {
      const years = runCashFlowProjection(worker);
      expect(years[0].totalTax).toBeCloseTo(calculateTotalTax(120_000, 'ON').totalTax, 0);
    });

    it('is the same as before when there is no inflation', () => {
      const years = runCashFlowProjection({ ...worker, inflationRate: 0 });
      for (const y of years.slice(0, 5)) {
        expect(y.totalTax).toBeCloseTo(calculateTotalTax(120_000, 'ON').totalTax, 0);
      }
    });

    it('lowers lifetime tax compared with frozen brackets', () => {
      const years = runCashFlowProjection(worker);
      const frozen = years.reduce(
        (s, y, i) => s + calculateTotalTax(120_000 * Math.pow(1.03, i), 'ON').totalTax,
        0,
      );
      const indexed = years.reduce((s, y) => s + y.totalTax, 0);
      expect(indexed).toBeLessThan(frozen);
    });
  });

  it('carries the tables forward to the current year first', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TAX_TABLE_YEAR + 2}-06-01T12:00:00Z`));
    const years = runCashFlowProjection(worker);
    expect(years[0].totalTax).toBeCloseTo(calculateTotalTax(120_000, 'ON', Math.pow(1.03, 2)).totalTax, 0);
  });

  it('never carries the tables backwards', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TAX_TABLE_YEAR - 1}-06-01T12:00:00Z`));
    const years = runCashFlowProjection(worker);
    expect(years[0].totalTax).toBeCloseTo(calculateTotalTax(120_000, 'ON').totalTax, 0);
  });
});

describe('taxMembersWithPensionSplitting with an index', () => {
  const people = [
    {
      id: 'a', province: 'ON' as const, age: 70, adult: true,
      incomeBeforeOas: 90_000, eligiblePension: 60_000, oasGross: 0,
      oasStartAge: 65, oasResidencyYears: 40,
    },
    {
      id: 'b', province: 'ON' as const, age: 68, adult: true,
      incomeBeforeOas: 10_000, eligiblePension: 0, oasGross: 0,
      oasStartAge: 65, oasResidencyYears: 40,
    },
  ];

  it('taxes less when the tables are indexed higher', () => {
    const low = taxMembersWithPensionSplitting(people, 1);
    const high = taxMembersWithPensionSplitting(people, 1.3);
    const sum = (r: typeof low) => r.reduce((s, x) => s + x.tax, 0);
    expect(sum(high)).toBeLessThan(sum(low));
  });
});
