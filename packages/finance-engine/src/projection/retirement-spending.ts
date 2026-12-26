/**
 * What a household spends, and every way the tools change it.
 *
 * A plan holds its spending in several fields that interact: recorded expenses or one yearly
 * amount, phases that scale them, `retirementIncome`, which takes the place of all of those from
 * retirement on, and two sets of rules that make spending give way. This module is the only one
 * that knows which field wins. The yearly step reads spending through it, and a tool that wants to
 * spend more, less or on something else asks it for the changed plan (ADR 0025).
 */
import type { CashFlowInput, ExpenseEntry, SpendingPhase } from './cash-flow.js';

/** The primary member's age when retirement spending starts: retirement, or now if already retired. */
export const retiredFrom = (plan: CashFlowInput): number => Math.max(plan.currentAge, plan.retirementAge);

/** The share of full spending in effect at an age. */
export function spendingFactorAt(phases: readonly SpendingPhase[] | undefined, age: number): number {
  let current: SpendingPhase | undefined;
  for (const phase of phases ?? []) {
    if (phase.fromAge <= age && (!current || phase.fromAge > current.fromAge)) current = phase;
  }
  return current?.factor ?? 1;
}

/** The recorded expenses, or the plan's one yearly amount as an expense that never ends. */
const recordedExpenses = (plan: CashFlowInput): ExpenseEntry[] =>
  plan.expenseEntries?.length ? plan.expenseEntries : [{ annualAmount: plan.annualExpenses }];

const activeAt = (entry: ExpenseEntry, age: number, endAge: number) =>
  age >= (entry.startAge ?? 0) && age <= (entry.endAge ?? endAge);

/** The level income in force at an age, or undefined when the plan's own spending is. */
const levelIncomeAt = (plan: CashFlowInput, age: number): number | undefined =>
  age >= plan.retirementAge ? plan.retirementIncome ?? undefined : undefined;

/** What the plan sets out to spend at an age, in today's dollars, before any rule cuts it. A level income includes debt payments. */
export function spendingSetFor(plan: CashFlowInput, age: number): number {
  const level = levelIncomeAt(plan, age);
  if (level != null) return level;
  return spendingFactorAt(plan.spendingPhases, age) * recordedExpenses(plan)
    .filter((e) => activeAt(e, age, plan.endAge))
    .reduce((sum, e) => sum + e.annualAmount, 0);
}

// ─── The yearly step's reading of it ─────────────────────────────────────────

export interface SpendingYear {
  age: number;
  isWorking: boolean;
  inflationFactor: number;
  /** Share of the household's spending one survivor needs, or 1. */
  survivorFactor: number;
  /** The first year alone: last year's spending says nothing about this one's. */
  startsAfresh: boolean;
}

export interface PlannedSpending {
  /** The share of full spending in effect. */
  factor: number;
  /**
   * What is left to live on, in the year's dollars. `debtPayments` come out of a level income and
   * are on top of any other spending, so leave out what clears a debt early. `marketCut` is the
   * share given up because savings are low.
   */
  living(debtPayments: number, marketCut?: number): number;
}

/** Reads a plan's spending year by year. Call the result once for each year, in order. */
export function readSpending(input: CashFlowInput): (year: SpendingYear) => PlannedSpending {
  const floor = input.flexSpendingFloor ?? 0.9;
  const ceiling = input.flexSpendingCeiling ?? 1.1;
  const later = input.spendingRules?.later;
  const recorded = recordedExpenses(input);
  let lastYear: number | null = null;

  return ({ age, isWorking, inflationFactor, survivorFactor, startsAfresh }) => {
    const level = isWorking ? undefined : input.retirementIncome ?? undefined;
    const factor = level == null ? spendingFactorAt(input.spendingPhases, age) * survivorFactor : survivorFactor;

    let full = 0;
    for (const entry of recorded) {
      if ((level != null && !entry.onTopOfIncome) || !activeAt(entry, age, input.endAge)) continue;
      full += entry.indexToInflation !== false ? entry.annualAmount * inflationFactor : entry.annualAmount;
    }
    let amount = full * factor;
    if (level != null) {
      amount += level * inflationFactor * survivorFactor;
    } else if (input.flexSpendingEnabled && !isWorking && lastYear !== null && !startsAfresh) {
      // Flexible spending (Guyton-Klinger style) keeps each year within a band around the last.
      const expected = lastYear * (1 + input.inflationRate);
      amount = Math.max(expected * floor, Math.min(expected * ceiling, amount));
    }
    lastYear = full * factor;

    const laterCut = !isWorking && later && age >= later.fromAge ? later.cut : 0;
    return {
      factor,
      living: (debtPayments, marketCut = 0) =>
        Math.max(0, level == null ? amount : amount - debtPayments) * ((1 - laterCut) * (1 - marketCut)),
    };
  };
}

/** For one run: the share of spending given up in a year that opens with these savings, less debts, in today's dollars. */
export function marketCuts(input: CashFlowInput): (openingSavings: number, isWorking: boolean) => number {
  const rule = input.spendingRules?.badMarkets;
  let atRetirement: number | null = null;
  return (openingSavings, isWorking) => {
    if (!rule || isWorking) return 0;
    atRetirement ??= openingSavings;
    // Taken as a drop, so that it also works for a household that retires owing more than it has.
    const drop = Math.abs(atRetirement) * (1 - rule.below);
    return openingSavings < atRetirement - drop ? rule.cut : 0;
  };
}

// ─── Changing it ─────────────────────────────────────────────────────────────

/** The plan with nothing that makes spending give way, for a tool that asks what the full amount does. */
export const atFullSpending = (plan: CashFlowInput): CashFlowInput =>
  ({ ...plan, flexSpendingEnabled: false, spendingRules: undefined });

/** The fields that make everything spent from retirement on `share` times what `plan` spends. */
export function retirementSpendingTimes(plan: CashFlowInput, share: number): Pick<CashFlowInput, 'spendingPhases' | 'retirementIncome'> {
  if (plan.retirementIncome != null) {
    return { spendingPhases: plan.spendingPhases, retirementIncome: plan.retirementIncome * share };
  }
  const from = retiredFrom(plan);
  const phases = [...(plan.spendingPhases ?? [])].sort((a, b) => a.fromAge - b.fromAge);
  return {
    spendingPhases: [
      ...phases.filter((p) => p.fromAge < from),
      { fromAge: from, factor: spendingFactorAt(phases, from) * share },
      ...phases.filter((p) => p.fromAge > from).map((p) => ({ ...p, factor: p.factor * share })),
    ],
  };
}

/** The plan with everything spent from retirement on multiplied by `share`. */
export const withRetirementSpending = (plan: CashFlowInput, share: number): CashFlowInput =>
  ({ ...plan, ...retirementSpendingTimes(plan, share) });

/** What `input` spends in retirement as a share of what `plan` does, when only `retirementSpendingTimes` changed it. */
export function retirementSpendingShare(input: CashFlowInput, plan: CashFlowInput): number {
  if (plan.retirementIncome != null) {
    return plan.retirementIncome > 0 ? (input.retirementIncome ?? 0) / plan.retirementIncome : 0;
  }
  const from = retiredFrom(plan);
  const before = spendingFactorAt(plan.spendingPhases, from);
  return before > 0 ? spendingFactorAt(input.spendingPhases, from) / before : 0;
}

/**
 * The plan's own spending from an age on, `scale` times its full amount and then following `steps`,
 * with debt payments on top and no rules. A level income becomes ordinary spending of that amount.
 */
export function withSpendingShape(plan: CashFlowInput, fromAge: number, steps: readonly SpendingPhase[], scale: number): CashFlowInput {
  const own = plan.retirementIncome == null ? plan : withLivingCosts(plan, fromAge, plan.retirementIncome);
  // Someone already past a step is spending the lower amount now, so the rest is relative to it.
  const start = spendingFactorAt(steps, fromAge);
  return {
    ...atFullSpending(own),
    spendingPhases: [
      ...(own.spendingPhases ?? []).filter((p) => p.fromAge < fromAge),
      { fromAge, factor: scale },
      ...steps.filter((s) => s.fromAge > fromAge).map((s) => ({ fromAge: s.fromAge, factor: (scale * s.factor) / start })),
    ],
  };
}

/** The plan spending the same yearly amount throughout retirement, with its debt payments out of it. */
export const withLevelIncome = (plan: CashFlowInput, perYear: number): CashFlowInput =>
  ({ ...plan, flexSpendingEnabled: false, retirementIncome: perYear });

/** The plan spending `perYear` from an age on, with its debt payments still to pay as well. */
export function withLivingCosts(plan: CashFlowInput, fromAge: number, perYear: number): CashFlowInput {
  const { retirementIncome: _, ...rest } = plan;
  return {
    ...rest,
    flexSpendingEnabled: false,
    expenseEntries: [
      ...recordedExpenses(plan).map((e) => ({ ...e, endAge: Math.min(e.endAge ?? plan.endAge, fromAge - 1) })),
      { annualAmount: perYear, startAge: fromAge },
    ],
    spendingPhases: [...(plan.spendingPhases ?? []).filter((p) => p.fromAge < fromAge), { fromAge, factor: 1 }],
  };
}

/** The plan with a cost of `perYear` added between two ages, whatever else it spends. */
export function withCost(plan: CashFlowInput, perYear: number, startAge: number, endAge: number): CashFlowInput {
  // Phases apply to every expense, and the amount given is already what this one costs.
  const factor = levelIncomeAt(plan, startAge) == null ? spendingFactorAt(plan.spendingPhases, startAge) : 1;
  return {
    ...plan,
    expenseEntries: [
      ...recordedExpenses(plan),
      { annualAmount: factor > 0 ? perYear / factor : perYear, startAge, endAge, onTopOfIncome: true },
    ],
  };
}
