/**
 * Withdrawal Order Optimizer
 *
 * Compares all built-in withdrawal strategies by running the cash-flow
 * projection engine once per strategy and summarising the results.
 */

import type { ProjectionYear, WithdrawalComparisonResult, WithdrawalStrategyResult, WithdrawalStrategyId } from '@retiree-plan/shared';
import { CAPITAL_GAINS_INCLUSION_RATE, governmentFigures, WITHDRAWAL_STRATEGY_IDS } from '@retiree-plan/shared';
import { firstShortfallYearIndex, runCashFlowProjection } from '../projection/cash-flow.js';
import { calculateTotalTax } from '../tax/canadian-tax.js';
import type { CashFlowInput } from '../projection/cash-flow.js';

const STRATEGY_NAMES: Record<WithdrawalStrategyId, string> = {
  'oas-optimized': 'OAS Optimized',
  'rrsp-first':    'RRSP First (Meltdown)',
  'tfsa-last':     'TFSA Last (Estate)',
  'non-reg-first': 'Non-Reg First (Cap Gains)',
  'rrsp-then-tfsa': 'RRSP Until Benefits, Then TFSA',
  'proportional':  'Proportional',
  'custom':        'Custom Order',
};

/** Strategies whose after-tax estates are this close count as equal. */
const ESTATE_TIE = 100;

/**
 * What the last year's savings are worth after tax: the RRSP/RRIF and half of
 * the non-registered gain are income in the final return, taxed as one person's.
 */
export function afterTaxEstateOf(lastYear: ProjectionYear | undefined, input: CashFlowInput): number {
  if (!lastYear) return 0;
  const gain = Math.max(0, lastYear.nonRegBalance - (lastYear.nonRegAcb ?? lastYear.nonRegBalance));
  const finalIncome = lastYear.rrspBalance + gain * CAPITAL_GAINS_INCLUSION_RATE;
  const index = Math.pow(1 + input.inflationRate, Math.max(0, lastYear.year - governmentFigures().year));
  const province =
    [...(input.provinceChanges ?? [])]
      .sort((a, b) => b.fromAge - a.fromAge)
      .find((c) => c.fromAge <= lastYear.age)?.province ?? input.province;
  return lastYear.totalNetWorth - calculateTotalTax(finalIncome, province, index).totalTax;
}

/**
 * Runs every built-in withdrawal strategy against `baseInput` and returns a
 * ranked comparison with a recommended strategy: the one that covers spending
 * the longest and then leaves the most after tax. Lifetime tax alone is not the
 * goal, because a strategy can pay less tax by giving up tax-free growth or by
 * running out of money sooner.
 *
 * The `custom` strategy is excluded unless the caller passes `includeCustom:
 * true` — it requires a `withdrawalOrder` to be set on the input.
 */
export function compareWithdrawalStrategies(
  baseInput: CashFlowInput,
  includeCustom = false,
): WithdrawalComparisonResult {
  const strategies = WITHDRAWAL_STRATEGY_IDS.filter(
    (id) => id !== 'custom' || includeCustom,
  ) as WithdrawalStrategyId[];

  const results: WithdrawalStrategyResult[] = strategies.map((strategyId) => {
    const years = runCashFlowProjection({ ...baseInput, withdrawalStrategy: strategyId });

    const totalLifetimeTax = years.reduce((sum, y) => sum + y.totalTax, 0);
    const totalOasClawback = years.reduce((sum, y) => sum + (y.oasClawback ?? 0), 0);
    const lastYear = years[years.length - 1];
    const finalNetWorth = lastYear?.totalNetWorth ?? 0;

    // Depletion: first year where all account balances reach zero
    const depletionYear = years.find(
      (y) => y.rrspBalance <= 0 && y.tfsaBalance <= 0 && y.nonRegBalance <= 0 && (y.cashBalance ?? 0) <= 0,
    );
    const portfolioDepletionAge = depletionYear?.age ?? null;

    const shortfallIndex = firstShortfallYearIndex(years);

    return {
      strategyId,
      strategyName: STRATEGY_NAMES[strategyId],
      totalLifetimeTax,
      totalOasClawback,
      finalNetWorth,
      afterTaxEstate: Math.round(afterTaxEstateOf(lastYear, baseInput)),
      firstShortfallAge: shortfallIndex === -1 ? null : years[shortfallIndex].age,
      portfolioDepletionAge,
    };
  });

  const coveredUntil = (r: WithdrawalStrategyResult) => r.firstShortfallAge ?? Infinity;
  const sorted = [...results].sort((a, b) => {
    if (coveredUntil(a) !== coveredUntil(b)) return coveredUntil(b) > coveredUntil(a) ? 1 : -1;
    const estateDiff = b.afterTaxEstate - a.afterTaxEstate;
    if (Math.abs(estateDiff) > ESTATE_TIE) return estateDiff;
    return a.totalLifetimeTax - b.totalLifetimeTax;
  });

  const best = sorted[0];
  const highestTax = Math.max(...results.map((r) => r.totalLifetimeTax));
  const lowestEstate = Math.min(...results.map((r) => r.afterTaxEstate));
  const estimatedSavings = highestTax - best.totalLifetimeTax;

  const reasonParts: string[] = [
    best.firstShortfallAge === null
      ? 'spending is covered for the full projection'
      : `spending is covered the longest, to age ${best.firstShortfallAge - 1}`,
  ];
  const extraEstate = best.afterTaxEstate - lowestEstate;
  if (best.firstShortfallAge === null && extraEstate > 1000) {
    reasonParts.push(`leaves ~$${Math.round(extraEstate / 1000)}k more after tax than the weakest strategy`);
  }
  const recommendationReason = `${reasonParts.join('; ').replace(/^./, (c) => c.toUpperCase())}.`;

  return {
    strategies: results,
    recommendedStrategyId: best.strategyId,
    recommendationReason,
    estimatedSavings: Math.max(0, estimatedSavings),
  };
}
