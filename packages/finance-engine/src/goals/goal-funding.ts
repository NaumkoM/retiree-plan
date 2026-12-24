/**
 * Goals paid for in priority order
 *
 * Puts each goal's cost into the household's own projection, most important first, and keeps it
 * only when every year is still paid for. Later goals get what the earlier ones left.
 */
import { firstShortfallYearIndex, runCashFlowProjection, type CashFlowInput } from '../projection/cash-flow.js';
import { outcomeOf, spendingFactorAt, withLowerReturns } from '../optimization/plan-outcome.js';

/** A stored goal. Amounts are in today's dollars. */
export interface PlannedGoal {
  id: string;
  name: string;
  targetAmount: number;
  /** The primary member's age. */
  targetAge?: number | null;
  /** 'essential' or 'discretionary'. */
  priority: string;
  /** 'retirement' (a yearly amount), 'legacy' (left at the end), 'purchase' or 'lifestyle'. */
  category: string;
}

export interface FundedGoal {
  id: string;
  name: string;
  status: 'paid-for' | 'not-paid-for' | 'needs-age';
  targetAmount: number;
  /** The most of the target that fits, with the more important goals paid for. */
  affordable: number;
  /** For a one-time goal that doesn't fit: the first later age at which all of it does. */
  possibleAge: number | null;
  /** Whether a paid-for goal, and those before it, still fit with returns 1 point lower. */
  holdsIfReturnsAreLower: boolean;
  /** Left at the end after tax with this goal and those before it, for a paid-for goal. */
  leftAtEnd: number | null;
}

export interface GoalFundingResult {
  /** First age at which the plan runs short before any goal is added, or null. */
  planRunsShortAt: number | null;
  /** Left at the end after tax with every paid-for goal. */
  leftAtEnd: number;
  /** In the order they were paid for. */
  goals: FundedGoal[];
}

/** Sorts goals with no age after the rest. */
const NO_AGE = 999;
const LATEST_DELAY_YEARS = 15;
/** `affordable` is found to this share of the goal. */
const PRECISION = 0.005;

/** The plan with the goals taken on so far. */
interface Commitments {
  input: CashFlowInput;
  /** What legacy goals need left at the end. */
  legacy: number;
}

function withExpense(input: CashFlowInput, annualAmount: number, startAge: number, endAge: number): CashFlowInput {
  // Spending phases apply to every expense, and a goal's amount is already what it costs.
  const factor = spendingFactorAt(input.spendingPhases, startAge);
  return {
    ...input,
    expenseEntries: [
      ...(input.expenseEntries?.length ? input.expenseEntries : [{ annualAmount: input.annualExpenses }]),
      { annualAmount: factor > 0 ? annualAmount / factor : annualAmount, startAge, endAge },
    ],
  };
}

/** What the plan already spends on living at an age, in today's dollars. */
function plannedSpendingAt(input: CashFlowInput, age: number): number {
  const entries = input.expenseEntries?.length ? input.expenseEntries : [{ annualAmount: input.annualExpenses }];
  return spendingFactorAt(input.spendingPhases, age) * entries
    .filter((e) => age >= (e.startAge ?? 0) && age <= (e.endAge ?? input.endAge))
    .reduce((sum, e) => sum + e.annualAmount, 0);
}

const isOneTime = (goal: PlannedGoal) => goal.category !== 'retirement' && goal.category !== 'legacy';

/** The commitments with `amount` of the goal added, at its own age or the one given. */
function take(on: Commitments, goal: PlannedGoal, amount: number, atAge?: number): Commitments {
  const { input } = on;
  if (goal.category === 'legacy') return { ...on, legacy: on.legacy + amount };
  if (goal.category === 'retirement') {
    const from = Math.max(input.currentAge, goal.targetAge ?? input.retirementAge);
    const extra = Math.max(0, amount - plannedSpendingAt(input, from));
    return extra > 0 ? { ...on, input: withExpense(input, extra, from, input.endAge) } : on;
  }
  const age = atAge ?? Math.max(input.currentAge, goal.targetAge!);
  return { ...on, input: withExpense(input, amount, age, age) };
}

function fits({ input, legacy }: Commitments): boolean {
  const years = runCashFlowProjection(input);
  if (firstShortfallYearIndex(years) !== -1) return false;
  return legacy <= 0 || outcomeOf(input, years).afterTaxEstate >= legacy;
}

function mostThatFits(on: Commitments, goal: PlannedGoal): number {
  if (!fits(on)) return 0;
  let low = 0;
  let high = 1;
  while (high - low > PRECISION) {
    const share = (low + high) / 2;
    if (fits(take(on, goal, goal.targetAmount * share))) low = share;
    else high = share;
  }
  return Math.round(goal.targetAmount * low);
}

function firstAgeThatFits(on: Commitments, goal: PlannedGoal): number | null {
  if (!isOneTime(goal) || !fits(on)) return null;
  const from = Math.max(on.input.currentAge, goal.targetAge!);
  const last = Math.min(on.input.endAge, from + LATEST_DELAY_YEARS);
  for (let age = from + 1; age <= last; age++) {
    if (fits(take(on, goal, goal.targetAmount, age))) return age;
  }
  return null;
}

const rank = (goal: PlannedGoal) => (goal.priority === 'essential' ? 0 : 1);

/** Pays for goals in order: essential first, then the soonest, then as given. */
export function fundGoals(plan: CashFlowInput, goals: readonly PlannedGoal[]): GoalFundingResult {
  // Flexible spending would smooth a one-time cost away instead of paying for it, and spending rules
  // (ADR 0022) would cut it. Goals are asked of the plan at its full spending.
  let on: Commitments = { input: { ...plan, flexSpendingEnabled: false, spendingRules: undefined }, legacy: 0 };
  const leftWith = ({ input }: Commitments) => outcomeOf(input, runCashFlowProjection(input)).afterTaxEstate;
  const planRunsShortAt = outcomeOf(on.input, runCashFlowProjection(on.input)).firstShortfallAge;

  const inOrder = [...goals].sort(
    (a, b) => rank(a) - rank(b) || (a.targetAge ?? NO_AGE) - (b.targetAge ?? NO_AGE),
  );
  const funded = inOrder.map((goal): FundedGoal => {
    const result = {
      id: goal.id, name: goal.name, targetAmount: goal.targetAmount,
      affordable: 0, possibleAge: null, holdsIfReturnsAreLower: false, leftAtEnd: null,
    };
    if (isOneTime(goal) && goal.targetAge == null) return { ...result, status: 'needs-age' };
    const withGoal = take(on, goal, goal.targetAmount);
    if (planRunsShortAt != null || !fits(withGoal)) {
      return {
        ...result,
        status: 'not-paid-for',
        affordable: mostThatFits(on, goal),
        possibleAge: firstAgeThatFits(on, goal),
      };
    }
    on = withGoal;
    return {
      ...result,
      status: 'paid-for',
      affordable: goal.targetAmount,
      holdsIfReturnsAreLower: fits({ ...on, input: withLowerReturns(on.input) }),
      leftAtEnd: leftWith(on),
    };
  });
  return { planRunsShortAt, leftAtEnd: leftWith(on), goals: funded };
}
