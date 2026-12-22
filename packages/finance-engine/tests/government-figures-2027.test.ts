import { governmentFigures, PROVINCES } from '@retiree-plan/shared';
import { describe, expect, it, vi } from 'vitest';
import { calculateContributionRoom } from '../src/contributions/contribution-room.js';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { calculateProvincialTax, calculateTotalTax, federalBasicPersonalAmount } from '../src/tax/canadian-tax.js';
import { calculatePayrollContributions } from '../src/tax/payroll.js';
import { provincialFigures } from '../src/tax/provincial-figures.js';

const on = (date: string) => vi.setSystemTime(new Date(`${date}T12:00:00`));

describe('2027 figures', () => {
  // taxtips.ca, combined federal and Ontario marginal rates for 2027.
  it.each([
    [30_000, 0.1905], [57_000, 0.2315], [80_000, 0.2965], [100_000, 0.3148], [112_000, 0.3389],
    [117_000, 0.3791], [130_000, 0.4341], [160_000, 0.4497], [300_000, 0.5353],
  ])('has the published combined Ontario marginal rate at %i', (income, rate) => {
    expect(calculateTotalTax(income, 'ON', 1, undefined, 2027).marginalRate).toBeCloseTo(rate, 3);
  });

  it('starts each Ontario surtax step where the published tables do', () => {
    const step = (income: number) =>
      calculateProvincialTax(income + 1, 'ON', undefined, 2027) - calculateProvincialTax(income, 'ON', undefined, 2027);
    // The published starts are $96,892 and $114,166.
    expect(step(96_880)).toBeCloseTo(0.0915, 4);
    expect(step(96_900)).toBeCloseTo(0.0915 * 1.2, 4);
    expect(step(114_150)).toBeCloseTo(0.1116 * 1.2, 4);
    expect(step(114_180)).toBeCloseTo(0.1116 * 1.56, 4);
  });

  it('reaches the published CPP, CPP2 and EI maximums', () => {
    const p = calculatePayrollContributions({ employment: 150_000, selfEmployment: 0, paysCpp: true, year: 2027 });
    expect(p.total).toBeCloseTo(4_209 + 428 + 1_161.12, 2);
    expect(p.deduction).toBeCloseTo(732 + 428, 2);
    expect(p.employmentAmount).toBe(1_540);
  });

  it('lowers the federal basic personal amount across its own bracket', () => {
    expect(federalBasicPersonalAmount(186_157, 2027)).toBe(16_879);
    expect(federalBasicPersonalAmount(265_203, 2027)).toBe(15_214);
  });

  it('phases out each age amount at the income printed on the TD1 form', () => {
    const goneAt = { AB: 91_326, BC: 83_633, MB: 52_602, NB: 89_155, NL: 89_616, NS: 71_028, NT: 108_526,
      NU: 133_479, ON: 91_369, PE: 80_000, SK: 85_429, YT: 110_626 };
    const { seniorCredits } = provincialFigures(2027);
    for (const [province, income] of Object.entries(goneAt)) {
      const { ageThreshold, ageAmount } = seniorCredits[province as keyof typeof goneAt]!;
      expect(Math.abs(ageThreshold + ageAmount / 0.15 - income), province).toBeLessThan(1);
    }
    const federal = governmentFigures(2027);
    expect(Math.abs(federal.federalAgeThreshold + federal.federalAgeAmount / 0.15 - 110_626)).toBeLessThan(1);
  });

  it('has rising brackets in every province and year', () => {
    for (const year of [2026, 2027]) {
      for (const province of PROVINCES) {
        const brackets = provincialFigures(year).brackets[province];
        expect(brackets.at(-1)!.max).toBe(Infinity);
        for (const b of brackets) expect(b.max, `${province} ${year}`).toBeGreaterThan(b.min);
      }
    }
  });
});

describe('moving to a new year', () => {
  const plan: CashFlowInput = {
    currentAge: 65, endAge: 67, province: 'ON', employmentIncome: 0, retirementAge: 60,
    annualExpenses: 40_000, inflationRate: 0.02, nominalReturnRate: 0.05, cppStartAge: 65, oasStartAge: 65,
    rrspBalance: 0, tfsaBalance: 0, nonRegBalance: 0,
    incomeSources: [{ type: 'Pension', annualAmount: 80_000 }],
  };

  it('keeps 2026 figures through December 31 and takes 2027 on January 1', () => {
    // Under 65 with no CPP or OAS, the pension is all that is taxed.
    const pensioner = { ...plan, currentAge: 60, endAge: 61 };
    const taxIn = (year: number) => calculateTotalTax(80_000, 'ON', 1, { age: 60, eligiblePensionIncome: 80_000 }, year).totalTax;
    on('2026-12-31');
    expect(governmentFigures().year).toBe(2026);
    expect(runCashFlowProjection(pensioner)[0].totalTax).toBeCloseTo(taxIn(2026), 1);
    on('2027-01-01');
    expect(governmentFigures().year).toBe(2027);
    expect(runCashFlowProjection(pensioner)[0].totalTax).toBeCloseTo(taxIn(2027), 1);
    expect(taxIn(2027)).toBeLessThan(taxIn(2026));
  });

  it('carries the CPP maximum forward with inflation while its new amount is unpublished', () => {
    on('2027-01-01');
    const { cpp } = governmentFigures();
    const yearsBehind = 2027 - cpp.benefitAmountsYear;
    expect(runCashFlowProjection(plan)[0].cppIncome).toBeCloseTo(cpp.maxMonthlyBenefitAt65 * 12 * 1.02 ** yearsBehind, 0);
  });

  it('uses the latest figures for later years and the first for earlier ones', () => {
    expect(governmentFigures(2035).year).toBe(2027);
    expect(governmentFigures(2020).year).toBe(2026);
  });

  it('gives new RRSP and TFSA room at the limits of the year', () => {
    const input = {
      currentRrspRoom: 0, currentTfsaRoom: 0, priorYearIncome: 300_000, currentAge: 40, retirementAge: 65,
      dateOfBirth: '1986-01-15', annualRrspContribution: 0, annualTfsaContribution: 0,
    };
    on('2026-12-31');
    expect(calculateContributionRoom(input)).toMatchObject({ rrsp: { annualNewRoom: 33_810 }, tfsa: { annualLimit: 7_000 } });
    on('2027-01-01');
    expect(calculateContributionRoom(input)).toMatchObject({ rrsp: { annualNewRoom: 35_390 }, tfsa: { annualLimit: 7_500 } });
  });
});
