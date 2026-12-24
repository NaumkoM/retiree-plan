import { describe, expect, it } from 'vitest';
import { firstShortfallYearIndex, prepareProjection, runCashFlowProjection, type CashFlowInput, type SpendingRules } from '../src/projection/cash-flow.js';
import { marketTrials } from '../src/simulation/monte-carlo.js';
import { findLevelIncome } from '../src/optimization/level-income.js';
import { buildHouseholdProjection } from '../src/projection/household-input.js';

const plan: CashFlowInput = {
  currentAge: 60, endAge: 90, province: 'ON', employmentIncome: 80_000, retirementAge: 62, annualExpenses: 60_000,
  inflationRate: 0.02, nominalReturnRate: 0.05, cppStartAge: 70, oasStartAge: 70,
  rrspBalance: 700_000, tfsaBalance: 150_000, nonRegBalance: 300_000, nonRegIncomeYield: 0.02,
  liabilities: [{ name: 'Loan', balance: 60_000, interestRate: 0.05, annualPayment: 9_000 }],
};
const badMarkets = { cut: 0.1, below: 0.75 };
const later = { cut: 0.15, fromAge: 75 };
/** Returns that lose 40% in the year the plan turns `age`, and earn `rate` in the others. */
const crashAt = (age: number, rate = 0.05) => Array.from({ length: 31 }, (_, i) => (60 + i === age ? -0.4 : rate));
/** A year's living spending, in today's dollars. */
const living = (input: CashFlowInput, age: number) => {
  const year = runCashFlowProjection(input).find((y) => y.age === age)!;
  return Math.round(year.livingExpenses! / 1.02 ** (age - 60));
};

describe('spending less from an age', () => {
  const input = { ...plan, spendingRules: { later } };

  it('cuts living costs from that age, and never debt payments', () => {
    expect(living(input, 74)).toBe(60_000);
    expect(living(input, 75)).toBe(51_000);
    const owing = { ...input, liabilities: [{ name: 'Loan', balance: 200_000, interestRate: 0.05, annualPayment: 10_000 }] };
    expect(runCashFlowProjection(owing).find((y) => y.age === 76)!.debtPayments).toBe(10_000);
  });

  it('applies to a level income after its debt payments', () => {
    const level = { ...input, retirementIncome: 60_000, liabilities: [{ name: 'Loan', balance: 200_000, interestRate: 0.05, annualPayment: 10_000 }] };
    const real = 1.02 ** 15;
    expect(living(level, 75)).toBe(Math.round((60_000 - 10_000 / real) * 0.85));
  });

  it('waits for retirement', () => {
    expect(living({ ...plan, spendingRules: { later: { cut: 0.15, fromAge: 60 } } }, 61)).toBe(60_000);
  });
});

describe('spending less when savings are low', () => {
  const input = { ...plan, spendingRules: { badMarkets }, yearlyReturnRates: crashAt(65) };

  it('cuts the year after savings fall, and not before', () => {
    const years = runCashFlowProjection(input);
    expect(years.filter((y) => y.spendingCutForMarkets).map((y) => y.age)[0]).toBe(66);
    expect(living(input, 65)).toBe(60_000);
    expect(living(input, 66)).toBe(54_000);
  });

  it('ends once savings recover', () => {
    const recovered = { ...input, yearlyReturnRates: crashAt(65).map((r, i) => (i > 5 ? 0.25 : r)) };
    const cut = runCashFlowProjection(recovered).filter((y) => y.spendingCutForMarkets).map((y) => y.age);
    expect(cut.length).toBeGreaterThan(0);
    expect(Math.max(...cut)).toBeLessThan(75);
  });

  it('adds to the later cut', () => {
    const both = { ...input, spendingRules: { badMarkets, later: { cut: 0.15, fromAge: 66 } } };
    expect(living(both, 66)).toBe(Math.round(60_000 * 0.85 * 0.9));
  });

  it('measures savings after debts, so a loan that bought an account cuts sooner', () => {
    const investment = { value: 200_000, costBasis: 150_000 };
    const loan = { name: 'Loan', balance: 180_000, interestRate: 0.05, investment };
    const fall = Array.from({ length: 31 }, (_, i) => (i === 3 ? -0.15 : 0.05));
    const cutAt = (p: CashFlowInput) => runCashFlowProjection(p).find((y) => y.spendingCutForMarkets)?.age;
    const without = { ...plan, liabilities: [], retirementIncome: 40_000, spendingRules: { badMarkets }, yearlyReturnRates: fall };
    const borrowed = { ...without, liabilities: [loan], rrspBalance: 300_000 };
    expect(cutAt(borrowed)).toBe(64);
    expect(cutAt(without)).not.toBe(64);
  });

  it('leaves a plan without rules, or whose savings hold up, exactly as it was', () => {
    const steady = { ...plan, annualExpenses: 40_000 };
    expect(runCashFlowProjection({ ...steady, spendingRules: { badMarkets } })).toEqual(runCashFlowProjection(steady));
  });
});

describe('the level income under spending rules', () => {
  const draw = { trials: 300, seed: 7 };
  const lasts = (perYear: number, spendingRules: SpendingRules) => {
    const run = prepareProjection({ ...plan, retirementIncome: perYear, spendingRules });
    return marketTrials({ ...plan, ...draw }).filter((m) => firstShortfallYearIndex(run(m)) === -1).length / draw.trials;
  };

  it('starts higher, and still lasts as often as it says', () => {
    const plain = findLevelIncome(plan, draw);
    expect(plain.rules).toBeNull();
    for (const spendingRules of [{ badMarkets }, { later }, { badMarkets, later }]) {
      const { perYear } = findLevelIncome({ ...plan, spendingRules }, draw);
      expect(perYear!).toBeGreaterThan(plain.perYear!);
      expect(lasts(perYear!, spendingRules)).toBeGreaterThanOrEqual(0.95);
    }
  });

  it('says what each year looks like in poor, middling and good markets', () => {
    const { perYear, rules } = findLevelIncome({ ...plan, spendingRules: { badMarkets, later } }, draw);
    expect(rules!.byAge.map((y) => y.age)).toEqual(Array.from({ length: 29 }, (_, i) => 62 + i));
    const at = (age: number) => rules!.byAge.find((y) => y.age === age)!;
    // Nobody has had a bad market yet in the first year.
    expect(at(62)).toMatchObject({ cutShare: 0, spending: { poor: perYear, middle: perYear, good: perYear } });
    expect(at(62).living.good).toBeLessThan(perYear!);
    expect(at(80).cutShare).toBeGreaterThan(0.1);
    expect(at(80).living).toEqual({ poor: Math.round(perYear! * 0.85 * 0.9), middle: expect.any(Number), good: Math.round(perYear! * 0.85) });
    expect(rules!.marketsWithCut).toBeGreaterThan(rules!.yearsWithCut);
    expect(rules!.typicalYearsCut).toBeGreaterThanOrEqual(1);
  });

  it('has no bad-market years when only age cuts spending', () => {
    const { rules } = findLevelIncome({ ...plan, spendingRules: { later } }, draw);
    expect(rules).toMatchObject({ marketsWithCut: 0, yearsWithCut: 0, typicalYearsCut: 0 });
  });
});

describe('a scenario\'s spending rules', () => {
  const household = { members: [{ id: 'm', name: 'Alex', dateOfBirth: '1970-01-01', incomeSources: [] }], accounts: [] };
  const rulesFrom = (spendingRules: unknown) => buildHouseholdProjection(household, { spendingRules })!.input.spendingRules;

  it('reach the engine without the ones that are off', () => {
    expect(rulesFrom({ badMarkets, later: null })).toEqual({ badMarkets });
    expect(rulesFrom({ later: { cut: 0, fromAge: 75 } })).toBeUndefined();
    expect(rulesFrom(null)).toBeUndefined();
  });
});
