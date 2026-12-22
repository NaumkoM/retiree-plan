import { describe, expect, it } from 'vitest';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';
import { toPropertyEntries } from '../src/projection/household-input.js';

const saver: CashFlowInput = {
  currentAge: 50,
  endAge: 80,
  province: 'ON',
  employmentIncome: 150_000,
  retirementAge: 60,
  annualExpenses: 60_000,
  inflationRate: 0,
  nominalReturnRate: 0.05,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 300_000,
  tfsaBalance: 0,
  nonRegBalance: 1_000_000,
};
const at = (input: CashFlowInput, age: number) => runCashFlowProjection(input).find((y) => y.age === age)!;

describe('yearly tax on what the non-registered account pays out', () => {
  it('taxes the income at the top rate the year it is paid', () => {
    const paid = at({ ...saver, nonRegIncomeYield: 0.02 }, 50);
    const plain = at(saver, 50);
    expect(paid.nonRegIncome).toBe(20_000);
    // Ontario's combined rate just above $150,000 is about 45%.
    expect((paid.totalTax - plain.totalTax) / 20_000).toBeCloseTo(0.45, 1);
    expect(paid.nonRegBalance).toBe(plain.nonRegBalance);
  });

  it('adds the income to the cost, so it is not taxed again as a gain', () => {
    const paid = at({ ...saver, nonRegIncomeYield: 0.02 }, 50);
    expect(paid.nonRegAcb).toBe(1_020_000);
    expect(at(saver, 50).nonRegAcb).toBe(1_000_000);
    // A return that is all paid out leaves no gain to tax later.
    expect(at({ ...saver, nonRegIncomeYield: 0.05 }, 62).nonRegCapitalGain).toBeCloseTo(0, 0);
  });

  it('splits it between the members who own the account', () => {
    const couple: CashFlowInput = {
      ...saver,
      nonRegIncomeYield: 0.02,
      members: [
        { id: 'a', name: 'Alex', province: 'ON', currentAge: 50 },
        { id: 'b', name: 'Sam', province: 'ON', currentAge: 50 },
      ],
      memberIncomeSources: [{ memberId: 'a', type: 'Employment', annualAmount: 150_000 }],
    };
    const paid = at(couple, 50);
    const plain = at({ ...couple, nonRegIncomeYield: 0 }, 50);
    // Sam has no other income, so Sam's half is under the basic amounts.
    const extra = (id: string) =>
      paid.memberBreakdown!.find((m) => m.memberId === id)!.tax - plain.memberBreakdown!.find((m) => m.memberId === id)!.tax;
    expect(extra('b')).toBeLessThan(200);
    expect(extra('a')).toBeGreaterThan(4_000);
  });
});

describe('property', () => {
  const home = { value: 1_000_000, primaryResidence: true };

  it('is reported beside savings and changes nothing until it is sold', () => {
    const plain = at(saver, 70);
    const owner = at({ ...saver, properties: [{ ...home, annualAppreciation: 0.02 }] }, 70);
    expect(owner.propertyValue).toBeCloseTo(1_000_000 * 1.02 ** 20, 0);
    expect(owner.totalNetWorth).toBe(plain.totalNetWorth);
  });

  it('moves the proceeds of a home into savings, tax-free, in the year it is sold', () => {
    const sold = { ...saver, properties: [{ ...home, sellAtAge: 70, netProceedsShare: 0.4 }] };
    const year = at(sold, 70);
    expect([year.propertyValue, year.propertySaleProceeds]).toEqual([0, 400_000]);
    expect(year.totalTax).toBeCloseTo(at(saver, 70).totalTax, 0);
    expect(year.totalNetWorth - at(saver, 70).totalNetWorth).toBeCloseTo(400_000, 0);
    expect(at(sold, 71).propertySaleProceeds).toBe(0);
  });

  it('taxes half the gain on a property that is not a home', () => {
    const cottage = { ...saver, properties: [{ value: 500_000, costBasis: 300_000, sellAtAge: 55 }] };
    const extra = at(cottage, 55).totalTax - at(saver, 55).totalTax;
    expect(extra).toBeGreaterThan(100_000 * 0.44);
    expect(extra).toBeLessThan(100_000 * 0.54);
  });

  it('is read from the household\'s records', () => {
    expect(toPropertyEntries([])).toBeUndefined();
    expect(toPropertyEntries([
      { name: 'Home', propertyType: 'PRIMARY_RESIDENCE', currentValue: 900_000, purchasePrice: 0, annualAppreciation: 0, sellAtAge: null, netProceedsPercent: 0.95 },
      { name: 'Cottage', propertyType: 'VACATION', currentValue: 400_000, purchasePrice: 250_000, annualAppreciation: 0.03, sellAtAge: 75, netProceedsPercent: 0.9 },
    ])).toEqual([
      { name: 'Home', value: 900_000, annualAppreciation: 0, netProceedsShare: 0.95, primaryResidence: true },
      { name: 'Cottage', value: 400_000, annualAppreciation: 0.03, sellAtAge: 75, netProceedsShare: 0.9, costBasis: 250_000, primaryResidence: false },
    ]);
  });
});
