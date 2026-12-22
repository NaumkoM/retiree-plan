import { describe, expect, it } from 'vitest';
import { governmentFigures } from '@retiree-plan/shared';
import { calculateCppSurvivorPension, cppWorkFactor } from '../src/benefits/government.js';
import { inTodaysDollars } from '../src/projection/todays-dollars.js';
import { firstShortfallYearIndex, runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';

const couple: CashFlowInput = {
  currentAge: 45,
  endAge: 90,
  province: 'ON',
  employmentIncome: 0,
  retirementAge: 65,
  annualExpenses: 90_000,
  inflationRate: 0,
  nominalReturnRate: 0.03,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 600_000,
  tfsaBalance: 150_000,
  nonRegBalance: 200_000,
  rrspContribution: 10_000,
  tfsaContribution: 7_000,
  members: [
    { id: 'a', name: 'Alex', province: 'ON', currentAge: 45, cppMonthlyAt65: 1_200 },
    { id: 'b', name: 'Sam', province: 'ON', currentAge: 43, retirementAge: 65, cppMonthlyAt65: 800 },
  ],
  memberIncomeSources: [
    { memberId: 'a', type: 'Employment', annualAmount: 120_000 },
    { memberId: 'b', type: 'Employment', annualAmount: 80_000 },
    { memberId: 'a', type: 'Pension', annualAmount: 20_000, startAge: 65 },
  ],
};
const at = (input: CashFlowInput, age: number) => runCashFlowProjection(input).find((y) => y.age === age)!;
const part = (input: CashFlowInput, age: number, id: string) => at(input, age).memberBreakdown!.find((m) => m.memberId === id)!;

describe('CPP after stopping work before 65', () => {
  it('forgives the years CPP leaves out and reduces the rest in proportion', () => {
    expect(cppWorkFactor(65, 65)).toBe(1);
    expect(cppWorkFactor(62, 65)).toBe(1); // 40 working years, 39 counted
    expect(cppWorkFactor(55, 65)).toBeCloseTo(33 / (47 * 0.83), 6);
    expect(cppWorkFactor(55, 60)).toBeCloseTo(33 / (42 * 0.83), 6); // a shorter period to average over
    expect(cppWorkFactor(70, 70)).toBe(1);
  });

  it('lowers the CPP in a projection that retires at 55, and leaves a retiree alone', () => {
    const at55: CashFlowInput = { ...couple, retirementAge: 55 };
    expect(part(at55, 70, 'a').cppIncome).toBeCloseTo(1_200 * 12 * (33 / (47 * 0.83)), 0);
    expect(part(at55, 70, 'b').cppIncome).toBeCloseTo(800 * 12, 0);
    const retired: CashFlowInput = { ...at55, memberIncomeSources: [] };
    expect(part(retired, 70, 'a').cppIncome).toBeCloseTo(1_200 * 12, 0);
  });

  it('takes a benefit fraction as final', () => {
    const single: CashFlowInput = {
      ...couple, members: undefined, memberIncomeSources: undefined, employmentIncome: 90_000, retirementAge: 55,
    };
    const max = governmentFigures().cpp.maxMonthlyBenefitAt65 * 12;
    const fraction = at({ ...single, cppBenefitFraction: 0.5 }, 70).cppIncome;
    expect(at(single, 70).cppIncome / fraction).toBeCloseTo(2 * (33 / (47 * 0.83)), 4);
    expect(fraction).toBeLessThanOrEqual(max * 0.55);
  });
});

describe('one spouse dying early', () => {
  const late: CashFlowInput = { ...couple, survivorCase: { memberId: 'a', lastAge: 60 } };

  it('changes nothing until the year after', () => {
    const together = runCashFlowProjection(couple).slice(0, 16);
    expect(runCashFlowProjection(late).slice(0, 16)).toEqual(together);
  });

  it('stops the late person\'s pay, CPP and OAS, and lowers spending', () => {
    const next = at(late, 61);
    expect(next.employmentIncome).toBeCloseTo(80_000, 0);
    expect(next.expenses).toBeCloseTo(63_000, 0);
    expect(next.rrspContributionYear + next.tfsaContributionYear).toBe(0);
    const later = part(late, 75, 'a');
    expect([later.cppIncome, later.oasIncome, later.tax, later.rrspWithdrawal]).toEqual([0, 0, 0, 0]);
  });

  it('pays the survivor a CPP survivor\'s pension and part of the workplace pension', () => {
    // Alex worked from 22 to 60: no more missing years than CPP leaves out.
    const sam59 = part(late, 61, 'b').cppIncome;
    expect(sam59).toBeCloseTo((1_200 * 0.375 + 238.17) * 12, -2);
    const sam73 = part(late, 75, 'b').cppIncome;
    expect(sam73).toBeLessThan((800 + 0.6 * 1_200) * 12 + 1);
    expect(sam73).toBeGreaterThan(1_500 * 12); // capped near one maximum pension
    expect(at(late, 75).employmentIncome).toBeCloseTo(12_000, 0);
  });

  it('gives the survivor every account, so RRIF minimums follow their age', () => {
    expect(part(late, 80, 'b').rrspWithdrawal).toBeCloseTo(at(late, 80).rrspWithdrawal, 0);
  });

  it('works when the other spouse is the one who dies, and pays insurance once', () => {
    const other: CashFlowInput = { ...couple, survivorCase: { memberId: 'b', lastAge: 50 } };
    const insured: CashFlowInput = { ...couple, survivorCase: { memberId: 'b', lastAge: 50, lifeInsurance: 500_000 } };
    expect(at(other, 53).employmentIncome).toBeCloseTo(120_000, 0);
    expect(at(insured, 53).cashBalance - at(other, 53).cashBalance).toBeCloseTo(500_000, -2);
    expect(at(insured, 54).cashBalance - at(other, 54).cashBalance).toBeLessThan(520_000);
  });

  it('is ignored without a second adult', () => {
    const alone: CashFlowInput = { ...couple, members: [couple.members![0]] };
    expect(runCashFlowProjection({ ...alone, survivorCase: { memberId: 'a', lastAge: 60 } })).toEqual(runCashFlowProjection(alone));
  });

  it('caps the survivor\'s pension at one full retirement pension', () => {
    const max = governmentFigures().cpp.maxMonthlyBenefitAt65 * 12;
    expect(calculateCppSurvivorPension({ age: 70, ownCpp: max, spouseCppAt65: max })).toBe(0);
    expect(calculateCppSurvivorPension({ age: 70, ownCpp: 0, spouseCppAt65: max })).toBeCloseTo(max * 0.6, 6);
    expect(calculateCppSurvivorPension({ age: 50, ownCpp: 0, spouseCppAt65: max })).toBeCloseTo(803.54 * 12, 0);
  });
});

describe('spending more than income before retirement', () => {
  const overspent: CashFlowInput = { ...couple, annualExpenses: 200_000, rrspContribution: 0, tfsaContribution: 0 };

  it('draws on savings, the RRSP last, instead of losing the gap', () => {
    const first = runCashFlowProjection(overspent)[0];
    expect(first.nonRegWithdrawal).toBeGreaterThan(0);
    expect(first.rrspWithdrawal).toBe(0);
    expect(first.netCashFlow).toBeCloseTo(0, 0);
  });

  it('runs short before retirement once everything is spent', () => {
    const years = runCashFlowProjection(overspent);
    const index = firstShortfallYearIndex(years);
    expect(index).toBeGreaterThan(0);
    expect(years[index].age).toBeLessThan(65);
  });
});

describe("results in today's dollars", () => {
  it('takes the inflation out of every amount and leaves ages and rates alone', () => {
    const years = runCashFlowProjection({ ...couple, inflationRate: 0.02 });
    const real = inTodaysDollars(years, 0.02);
    expect(real[0].expenses).toBe(years[0].expenses);
    expect(real[30].expenses).toBeCloseTo(90_000, 0);
    expect(real[30].memberBreakdown![0].cppIncome).toBeCloseTo(1_200 * 12, 0);
    expect([real[30].age, real[30].year, real[30].appliedReturnRate]).toEqual([75, years[30].year, 0.03]);
    expect(inTodaysDollars([], 0.02)).toEqual([]);
  });
});
