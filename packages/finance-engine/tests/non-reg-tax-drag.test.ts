import { describe, it, expect } from 'vitest';
import { runCashFlowProjection, type CashFlowInput } from '../src/projection/cash-flow.js';

const saver = (overrides: Partial<CashFlowInput> = {}): CashFlowInput => ({
  currentAge: 50,
  endAge: 90,
  province: 'ON',
  employmentIncome: 120_000,
  retirementAge: 65,
  annualExpenses: 60_000,
  inflationRate: 0,
  nominalReturnRate: 0.06,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 300_000,
  tfsaBalance: 100_000,
  nonRegBalance: 500_000,
  ...overrides,
});

const retiree = (overrides: Partial<CashFlowInput> = {}): CashFlowInput => ({
  currentAge: 70,
  endAge: 90,
  province: 'ON',
  employmentIncome: 0,
  retirementAge: 65,
  annualExpenses: 40_000,
  inflationRate: 0,
  nominalReturnRate: 0.06,
  cppStartAge: 65,
  oasStartAge: 65,
  rrspBalance: 0,
  tfsaBalance: 2_000_000,
  nonRegBalance: 3_000_000,
  ...overrides,
});

describe('non-registered tax drag', () => {
  it('takes the drag off the non-registered balance', () => {
    const [plain] = runCashFlowProjection(saver());
    const [dragged] = runCashFlowProjection(saver({ nonRegTaxDragRate: 0.25 }));
    // Growth on $500K at 6% is $30K, so 25% of it is $7.5K.
    expect(dragged.nonRegTaxDrag).toBe(7_500);
    expect(plain.nonRegBalance - dragged.nonRegBalance).toBeCloseTo(7_500, 0);
  });

  it('does not charge income tax on the drag as well', () => {
    const [plain] = runCashFlowProjection(saver());
    const [dragged] = runCashFlowProjection(saver({ nonRegTaxDragRate: 0.25 }));
    expect(dragged.totalTax).toBe(plain.totalTax);
  });

  it('does not count the drag as income for the OAS clawback', () => {
    // A retiree living off a TFSA with a large non-registered account: before
    // the fix the drag pushed net income over the clawback threshold.
    const [plain] = runCashFlowProjection(retiree());
    const [dragged] = runCashFlowProjection(retiree({ nonRegTaxDragRate: 0.5 }));
    expect(dragged.nonRegTaxDrag).toBe(90_000);
    expect(dragged.oasClawback ?? 0).toBe(plain.oasClawback ?? 0);
    expect(dragged.totalTax).toBe(plain.totalTax);
  });

  it('does not add the drag to each person\'s income in a two-person plan', () => {
    const couple = (rate: number) =>
      saver({
        nonRegTaxDragRate: rate,
        members: [
          { id: 'a', name: 'A', province: 'ON', currentAge: 50 },
          { id: 'b', name: 'B', province: 'ON', currentAge: 48 },
        ],
        memberIncomeSources: [
          { memberId: 'a', type: 'Employment', annualAmount: 90_000 },
          { memberId: 'b', type: 'Employment', annualAmount: 60_000 },
        ],
      });
    const [plain] = runCashFlowProjection(couple(0));
    const [dragged] = runCashFlowProjection(couple(0.25));
    expect(dragged.nonRegTaxDrag).toBeGreaterThan(0);
    expect(dragged.totalTax).toBe(plain.totalTax);
  });

  it('leaves plans without a drag unchanged', () => {
    const rows = runCashFlowProjection(saver({ nonRegTaxDragRate: 0 }));
    expect(rows.every((r) => (r.nonRegTaxDrag ?? 0) === 0)).toBe(true);
    expect(rows).toEqual(runCashFlowProjection(saver()));
  });
});
