/**
 * What a scenario assumes, from its stored JSON to the household the engine sees (ADR 0027). The
 * names and limits are the shared schema's; this module reads them from storage, checks them on
 * the way in, lays one run's changes over them, and applies the ones that are about a person or
 * a record. The web pages, the API and the projection builder all ask it.
 */
import {
  describeContractIssues, scenarioParametersSchema, type PlanChanges, type ScenarioParameters,
} from '@retiree-plan/shared';
import type { ProjectionExpense } from './household-input.js';

/** What a projection assumes when neither the scenario nor the household says. */
export const PROJECTION_DEFAULTS = {
  retirementAge: 65,
  lifeExpectancy: 100,
  inflationRate: 0.02,
  expectedReturnRate: 0.06,
  cppStartAge: 70,
  oasStartAge: 70,
  annualExpenses: 60_000,
  province: 'ON',
} as const;

/** What a new scenario starts from, and what the builder assumes for the rest. */
export const SCENARIO_DEFAULTS = {
  retirementAge: PROJECTION_DEFAULTS.retirementAge,
  lifeExpectancy: PROJECTION_DEFAULTS.lifeExpectancy,
  annualExpenses: PROJECTION_DEFAULTS.annualExpenses,
  inflationRate: PROJECTION_DEFAULTS.inflationRate,
  expectedReturnRate: PROJECTION_DEFAULTS.expectedReturnRate,
  volatility: 0.12,
  cppStartAge: PROJECTION_DEFAULTS.cppStartAge,
  oasStartAge: PROJECTION_DEFAULTS.oasStartAge,
  rrifStartAge: 71,
  flexSpending: false,
  flexFloor: 0.9,
  flexCeiling: 1.2,
  nonRegTaxDragRate: 0,
  glidePathSteps: [],
  spendingPhases: [],
  provinceChanges: [],
  cashSavingsRate: 0.025,
  investSurplus: false,
  withdrawalStrategy: 'oas-optimized',
} satisfies ScenarioParameters;

export type ProjectionDefaultName = keyof typeof PROJECTION_DEFAULTS;

/** Names that stored or imported scenarios have used, and the assumption each one is. */
const OLD_NAMES: Readonly<Record<string, keyof ScenarioParameters>> = {
  expectedReturn: 'expectedReturnRate',
  rrifConversionAge: 'rrifStartAge',
  flexSpendingEnabled: 'flexSpending',
  flexSpendingFloor: 'flexFloor',
  flexSpendingCeiling: 'flexCeiling',
};

const isKnown = (name: string): name is keyof ScenarioParameters => Object.hasOwn(scenarioParametersSchema.shape, name);

/** The JSON object of a stored scenario, or null when it holds none. */
function storedObject(raw: unknown): Record<string, unknown> | null {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Old names replaced and what is null left out, since null means not set. */
function currentNames(stored: Record<string, unknown>): Record<string, unknown> {
  const named: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(stored)) {
    const now = OLD_NAMES[name] ?? name;
    if (value == null || (now !== name && stored[now] != null)) continue;
    named[now] = value;
  }
  return named;
}

/**
 * A stored scenario's assumptions, from its JSON or the object already read from it. A stored
 * scenario always loads: an unreadable one assumes nothing, and names nothing reads are left out.
 */
export function parseScenarioParameters(raw: unknown): ScenarioParameters {
  const known = Object.entries(currentNames(storedObject(raw) ?? {})).filter(([name]) => isKnown(name));
  return Object.fromEntries(known) as ScenarioParameters;
}

/**
 * Checks assumptions about to be stored: what to store, or what is wrong, one line each. Unlike
 * reading, a name nothing reads is a problem, because whoever sends it expects it to count. One
 * that the scenario already had (`stored`) is dropped instead, so an old scenario can be saved.
 */
export function checkScenarioParameters(
  given: unknown,
  stored?: unknown,
): { parameters: ScenarioParameters } | { problems: string[] } {
  const object = storedObject(given);
  if (!object) return { problems: ['parameters: Expected an object of assumptions'] };
  const before = storedObject(stored) ?? {};
  const kept = Object.entries(currentNames(object)).filter(
    ([name]) => isKnown(name) || !(Object.hasOwn(before, name) || name === 'province'),
  );
  const checked = scenarioParametersSchema.safeParse(Object.fromEntries(kept));
  return checked.success ? { parameters: checked.data } : { problems: describeContractIssues(checked.error) };
}

/**
 * The household as one scenario sees it: `memberRetirementAges` replaces the stored retirement
 * age of members other than the primary one (whose age is the scenario's `retirementAge`),
 * `memberBenefitStarts` gives a member their own CPP and OAS start ages, and `recordChanges`
 * replaces an income's or expense's amount or ages. All are keyed by id.
 * An id that no longer exists changes nothing. Returns copies; the stored plan is untouched.
 */
export function applyScenarioChanges<M extends any, E extends ProjectionExpense>(
  members: M[],
  expenses: E[] | null | undefined,
  params: ScenarioParameters | null | undefined,
): { members: M[]; expenses: E[] | null | undefined } {
  const ages = params?.memberRetirementAges ?? {};
  const starts = params?.memberBenefitStarts ?? {};
  const changes = params?.recordChanges ?? {};
  if (![ages, starts, changes].some((given) => Object.keys(given).length)) return { members, expenses };

  const changed = <T extends { id?: string }>(record: T): T => {
    const change = record.id ? changes[record.id] : undefined;
    if (!change) return record;
    return {
      ...record,
      ...(change.annualAmount != null ? { annualAmount: change.annualAmount } : {}),
      ...(change.startAge != null ? { startAge: change.startAge } : {}),
      ...(change.endAge != null ? { endAge: change.endAge } : {}),
    };
  };
  return {
    members: members.map((member: any) => ({
      ...member,
      ...(ages[member.id] != null ? { retirementAge: ages[member.id] } : {}),
      ...(starts[member.id]?.cppStartAge != null ? { cppStartAge: starts[member.id].cppStartAge } : {}),
      ...(starts[member.id]?.oasStartAge != null ? { oasStartAge: starts[member.id].oasStartAge } : {}),
      ...(member.incomeSources ? { incomeSources: member.incomeSources.map(changed) } : {}),
    })),
    expenses: expenses?.map(changed),
  };
}

/** The stored records that a change can name. */
export interface ChangeableRecords {
  members: readonly { id: string; incomeSources?: readonly { id: string }[] | null }[];
  expenses: readonly { id: string }[];
  liabilities: readonly { id: string; investmentAccountId?: string | null }[];
}

/**
 * Why one run's changes would not all take effect on this household, or null when they would. An
 * answer that ignored one would not be the answer asked for. A stored scenario is not held to
 * this: it may outlive a record it names (ADR 0018).
 */
export function changeWithoutEffect(changes: PlanChanges, plan: ChangeableRecords, primaryMemberId?: string): string | null {
  const people = new Set(plan.members.map((m) => m.id));
  if (Object.keys({ ...changes.memberRetirementAges, ...changes.memberBenefitStarts }).some((id) => !people.has(id))) {
    return 'changes names someone who is not in this household.';
  }
  if (primaryMemberId && changes.memberRetirementAges?.[primaryMemberId] != null) {
    return "Set the age of the person the plan counts by with retirementAge, not memberRetirementAges.";
  }
  const records = new Set([...plan.members.flatMap((m) => m.incomeSources ?? []), ...plan.expenses].map((record) => record.id));
  if (Object.keys(changes.recordChanges ?? {}).some((id) => !records.has(id))) {
    return 'changes names an income or expense that is not in this household.';
  }
  for (const [id, loan] of Object.entries(changes.loanPlans ?? {})) {
    const debt = plan.liabilities.find((d) => d.id === id);
    if (!debt) return 'changes names a debt that is not in this household.';
    if (!debt.investmentAccountId && (loan.payouts || loan.whenSold || loan.sell || loan.spareSavings)) {
      return 'Link the debt to the account it bought before choosing what happens to that account.';
    }
  }
  return null;
}

/**
 * A scenario's parameters with one run's changes laid over them (ADR 0018). What is keyed by
 * id is merged id by id, so changing one person or record keeps the scenario's others.
 */
export function withPlanChanges(params: ScenarioParameters, changes: PlanChanges): ScenarioParameters {
  const byId = (name: 'recordChanges' | 'memberBenefitStarts' | 'loanPlans') => {
    const merged: Record<string, object> = { ...params[name] };
    for (const [id, change] of Object.entries(changes[name] ?? {})) merged[id] = { ...merged[id], ...change };
    return merged;
  };
  return {
    ...params,
    ...changes,
    memberRetirementAges: { ...params.memberRetirementAges, ...changes.memberRetirementAges },
    memberBenefitStarts: byId('memberBenefitStarts'),
    recordChanges: byId('recordChanges'),
    ...(params.loanPlans || changes.loanPlans ? { loanPlans: byId('loanPlans') } : {}),
  };
}
