/**
 * Household plan to projection input: the one module that turns a stored household
 * (members, income, accounts, debts, expenses) and a scenario into the engine's
 * CashFlowInput. Before it, each web page and outside callers built their own copy.
 */
import { bucketAccounts, engineBucketOf, type ExcludedAccount, type LoanPlan, type PlanChanges, type SpendingRulesPlan } from '@retiree-plan/shared';
import type { CashFlowInput, LiabilityEntry, PropertyEntry, SpendingRules } from './cash-flow.js';

/** Age in full years on a given day. */
export function ageOn(dateOfBirth: string | Date, today: Date = new Date()): number {
  const dob = new Date(dateOfBirth);
  let age = today.getFullYear() - dob.getFullYear();
  const monthDiff = today.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) age--;
  return age;
}

/** The stored household fields a projection reads. */
export interface ProjectionHousehold {
  /** The member whose ages the plan counts in, when the household chose one. */
  primaryMemberId?: string | null;
  members: any[];
  accounts: any[];
  liabilities?: any[] | null;
  realEstateProperties?: any[] | null;
}

export interface HouseholdProjection {
  input: CashFlowInput;
  /** Balances the projection leaves out, with the reason to show the user. */
  excludedAccounts: ExcludedAccount[];
  /** The member whose ages the plan counts in. */
  primaryMemberId: string;
  /** Assumptions the scenario or household leaves out, filled with `PROJECTION_DEFAULTS`. */
  defaultsUsed: ProjectionDefaultName[];
}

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

export type ProjectionDefaultName = keyof typeof PROJECTION_DEFAULTS;

const ENGINE_EXCLUDED_INCOME = new Set(['CPP', 'OAS']);

/**
 * Per-person fields for the projection: each member's own age, retirement
 * age and CPP estimate, and their income sources. With these the engine pays
 * CPP and OAS to each adult at their own age, taxes each person on their own
 * income, and splits pension income between spouses.
 *
 * The primary member's retirement age is left to the scenario, so a page
 * that varies retirementAge (Earliest Retirement) still drives it.
 */
export function buildMemberPayload(members: any[], primaryMemberId?: string, today: Date = new Date()) {
  const list = (members ?? []).filter((m: any) => m?.id);
  if (!list.length) return {};
  return {
    members: list.map((m: any) => ({
      id: m.id,
      name: m.name,
      province: m.province,
      ...(m.dateOfBirth ? { currentAge: ageOn(m.dateOfBirth, today) } : {}),
      ...(m.id !== primaryMemberId && m.retirementAge != null ? { retirementAge: m.retirementAge } : {}),
      ...(m.cppStartAge != null ? { cppStartAge: m.cppStartAge } : {}),
      ...(m.oasStartAge != null ? { oasStartAge: m.oasStartAge } : {}),
      ...(m.cppExpectedBenefit != null && m.cppExpectedBenefit > 0 ? { cppMonthlyAt65: m.cppExpectedBenefit } : {}),
    })),
    memberIncomeSources: list.flatMap((m: any) =>
      (m.incomeSources ?? [])
        .filter((src: any) => !ENGINE_EXCLUDED_INCOME.has(src.type))
        .map((src: any) => ({
          memberId: m.id,
          type: src.type as string | undefined,
          annualAmount: src.annualAmount as number,
          startAge: src.startAge as number | undefined,
          endAge: src.endAge as number | undefined,
          indexToInflation: src.indexToInflation !== false,
        })),
    ),
  };
}

/** A stored account that a loan can have bought. */
type LoanAccount = { id?: string; balance?: number | null; costBasis?: number | null; annualInvestmentIncome?: number | null };

/**
 * Maps the household's stored debts to the engine's LiabilityEntry list, with a scenario's way of
 * paying each down laid over it. A debt linked to one of `accounts` (the non-registered ones the
 * plan counts) carries that account; when several name the same one, only the first does.
 * Returns undefined when there are none, so the payload stays unchanged.
 */
export function toLiabilityEntries(
  liabilities: any[] | null | undefined,
  options: { accounts?: readonly LoanAccount[]; loanPlans?: Record<string, LoanPlan>; ownYields?: boolean } = {},
): LiabilityEntry[] | undefined {
  const list = (liabilities ?? []).filter((l) => l && Number(l.balance) > 0);
  if (!list.length) return undefined;
  const taken = new Set<string>();
  return list.map((l) => {
    const { payouts, whenSold, sell, spareSavings, ...payment }: LoanPlan = options.loanPlans?.[l.id] ?? {};
    const { annualPayment, payoffAge } = { annualPayment: l.annualPayment, payoffAge: l.payoffAge, ...payment };
    const account = options.accounts?.find((a) => a.id != null && a.id === l.investmentAccountId && !taken.has(a.id));
    if (account) taken.add(account.id!);
    return {
      name: l.name,
      balance: Number(l.balance),
      interestRate: Number(l.interestRate ?? 0),
      ...(annualPayment != null ? { annualPayment: Number(annualPayment) } : {}),
      ...(payoffAge != null ? { payoffAge: Number(payoffAge) } : {}),
      ...(l.interestDeductible ? { interestDeductible: true } : {}),
      ...(l.memberId ? { memberId: l.memberId } : {}),
      ...(account
        ? {
            investment: {
              value: Math.max(0, account.balance ?? 0),
              ...(account.costBasis != null ? { costBasis: account.costBasis } : {}),
              ...(options.ownYields ? { incomeYield: knownIncomeYield([account]) ?? 0 } : {}),
              ...(payouts ? { payouts } : {}),
              ...(whenSold ? { whenSold } : {}),
              ...(sell ? { sell } : {}),
              ...(spareSavings ? { spareSavings } : {}),
            },
          }
        : {}),
    };
  });
}

/**
 * What the non-registered accounts cost, for the gain taxed when they are sold.
 * An account with no recorded cost counts as having no gain. Undefined when none
 * has a cost, which the engine reads the same way.
 */
export function knownCostBasis(
  accounts: readonly { balance?: number | null; costBasis?: number | null }[],
): number | undefined {
  if (!accounts.some((a) => a.costBasis != null)) return undefined;
  return accounts.reduce((sum, a) => sum + (a.costBasis ?? a.balance ?? 0), 0);
}

/**
 * Dividends and interest the non-registered accounts pay in a year, as a share of their balance,
 * from the amount recorded on each account. Undefined when none is recorded.
 */
export function knownIncomeYield(
  accounts: readonly { balance?: number | null; annualInvestmentIncome?: number | null }[],
): number | undefined {
  const paid = accounts.reduce((sum, a) => sum + (a.annualInvestmentIncome ?? 0), 0);
  const balance = accounts.reduce((sum, a) => sum + (a.balance ?? 0), 0);
  if (paid <= 0 || balance <= 0) return undefined;
  return Math.round(Math.min(1, paid / balance) * 10_000) / 10_000;
}

/**
 * The household's property for the engine. Rent isn't taken from it: enter rent as a Rental
 * income, which follows a person and their tax. A property with no purchase price is sold with
 * no taxable gain.
 */
export function toPropertyEntries(properties: any[] | null | undefined): PropertyEntry[] | undefined {
  const list = (properties ?? []).filter((p) => p && Number(p.currentValue) > 0);
  if (!list.length) return undefined;
  return list.map((p) => ({
    name: p.name,
    value: Number(p.currentValue),
    annualAppreciation: Number(p.annualAppreciation ?? 0),
    ...(p.sellAtAge != null ? { sellAtAge: Number(p.sellAtAge) } : {}),
    ...(p.netProceedsPercent != null ? { netProceedsShare: Number(p.netProceedsPercent) } : {}),
    ...(Number(p.purchasePrice) > 0 ? { costBasis: Number(p.purchasePrice) } : {}),
    primaryResidence: p.propertyType === 'PRIMARY_RESIDENCE',
  }));
}

/** A scenario's spending rules for the engine, without the ones that are off (null, or a cut of nothing). */
function spendingRulesOf(rules: SpendingRulesPlan | null | undefined): { spendingRules?: SpendingRules } {
  const on = Object.fromEntries(Object.entries(rules ?? {}).filter(([, rule]) => rule != null && rule.cut > 0));
  return Object.keys(on).length ? { spendingRules: on } : {};
}

export interface ProjectionExpense {
  id?: string;
  annualAmount: number;
  startAge?: number | null;
  endAge?: number | null;
  indexToInflation?: boolean;
}

type AttributionMode = 'JOINT_UNSPECIFIED' | 'SINGLE_MEMBER' | 'JOINT_PERCENTAGE';

interface AttributionHistoryEntry {
  effectiveYear: number;
  mode?: AttributionMode | string;
  primaryMemberId?: string | null;
  secondaryMemberId?: string | null;
  primaryPercentage?: number | null;
  secondaryPercentage?: number | null;
}

function resolveAccountSharesForYear(
  account: any,
  year: number,
  memberIds: string[],
  jointOwnerIds: string[] = memberIds,
): Record<string, number> {
  if (!memberIds.length) return {};

  const history = ((account.taxAttributionHistory ?? []) as AttributionHistoryEntry[])
    .filter((h) => Number.isFinite(h.effectiveYear))
    .sort((a, b) => a.effectiveYear - b.effectiveYear);

  const active = [...history].reverse().find((h) => h.effectiveYear <= year);
  const mode = (active?.mode ?? 'JOINT_UNSPECIFIED') as AttributionMode;
  const shares = Object.fromEntries(memberIds.map((id) => [id, 0])) as Record<string, number>;

  if (mode === 'SINGLE_MEMBER' && active?.primaryMemberId && memberIds.includes(active.primaryMemberId)) {
    shares[active.primaryMemberId] = 1;
    return shares;
  }

  if (mode === 'JOINT_PERCENTAGE' && active?.primaryMemberId && memberIds.includes(active.primaryMemberId)) {
    const p1 = active.primaryPercentage ?? 0.5;
    const p2 = active.secondaryPercentage ?? (1 - p1);
    shares[active.primaryMemberId] = Math.max(0, p1);
    if (active.secondaryMemberId && memberIds.includes(active.secondaryMemberId)) {
      shares[active.secondaryMemberId] = Math.max(0, p2);
    }
    const total = Object.values(shares).reduce((s, v) => s + v, 0);
    if (total > 0) {
      for (const id of memberIds) shares[id] = shares[id] / total;
      return shares;
    }
  }

  // No recorded owner: the account belongs to the household's adults.
  const owners = jointOwnerIds.filter((id) => memberIds.includes(id));
  const splitAmong = owners.length ? owners : memberIds;
  for (const id of splitAmong) shares[id] = 1 / splitAmong.length;
  return shares;
}

/**
 * The members who share an account with no recorded owner: the adults, since
 * children don't own the household's savings. A member without a birth date
 * counts as an adult; with no adults at all, everyone shares.
 */
export function jointOwnerIdsOf(members: any[], today: Date = new Date()): string[] {
  const ids = members.filter((m: any) => m?.id).map((m: any) => m.id as string);
  const adults = members
    .filter((m: any) => m?.id && (!m.dateOfBirth || ageOn(m.dateOfBirth, today) >= 18))
    .map((m: any) => m.id as string);
  return adults.length ? adults : ids;
}

/** The adults' recorded unused TFSA room. Undefined unless every adult has one recorded. */
export function knownTfsaRoom(members: any[], today: Date = new Date()): { unused: number; people: number } | undefined {
  const adultIds = jointOwnerIdsOf(members, today);
  const rooms = members.filter((m: any) => adultIds.includes(m?.id)).map((m: any) => m.tfsaContributionRoom);
  if (!rooms.length || rooms.some((room) => room == null)) return undefined;
  return { unused: rooms.reduce((sum, room) => sum + Math.max(0, room), 0), people: rooms.length };
}

/** What one scenario changes about a stored income or expense. Unset fields keep the stored value. */
export interface ScenarioRecordChange {
  annualAmount?: number;
  startAge?: number;
  endAge?: number;
}

/**
 * The household as one scenario sees it: `memberRetirementAges` replaces the stored retirement
 * age of members other than the primary one (whose age is the scenario's `retirementAge`),
 * `memberBenefitStarts` gives a member their own CPP and OAS start ages, and `recordChanges` replaces an income's or expense's amount or ages. All are keyed by id.
 * An id that no longer exists changes nothing. Returns copies; the stored plan is untouched.
 */
export function applyScenarioChanges<M extends any, E extends ProjectionExpense>(
  members: M[],
  expenses: E[] | null | undefined,
  params: Record<string, any> | null | undefined,
): { members: M[]; expenses: E[] | null | undefined } {
  const ages: Record<string, number> = params?.memberRetirementAges ?? {};
  const starts: Record<string, { cppStartAge?: number; oasStartAge?: number }> = params?.memberBenefitStarts ?? {};
  const changes: Record<string, ScenarioRecordChange> = params?.recordChanges ?? {};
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

/**
 * A scenario's parameters with one run's changes laid over them (ADR 0018). What is keyed by
 * id is merged id by id, so changing one person or record keeps the scenario's others.
 */
export function withPlanChanges(params: Record<string, any>, changes: PlanChanges): Record<string, any> {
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

/**
 * The member whose ages the plan counts in: the one the household chose (ADR 0020), or else the
 * one with the highest total income.
 */
export function primaryMemberOf<M extends { id: string; incomeSources?: { annualAmount: number }[] | null }>(
  members: readonly M[],
  chosenId?: string | null,
): M | undefined {
  const chosen = chosenId ? members.find((m) => m.id === chosenId) : undefined;
  if (chosen) return chosen;
  const income = (m: M) => m.incomeSources?.reduce((sum, i) => sum + i.annualAmount, 0) ?? 0;
  return [...members].sort((a, b) => income(b) - income(a))[0];
}

/**
 * Builds the engine input for a household and one scenario's parameters, plus the
 * accounts the projection leaves out. The one path from stored household data to a
 * projection: the API's household projection routes and the web pages both use it.
 * Returns null when the household has no members.
 */
export function buildHouseholdProjection(
  household: ProjectionHousehold,
  parsedParams: Record<string, any> | null | undefined,
  storedExpenses?: ProjectionExpense[] | null,
  options: { today?: Date } = {},
): HouseholdProjection | null {
  const today = options.today ?? new Date();
  const storedMembers = household.members ?? [];
  const { members, expenses: expenseItems } = applyScenarioChanges(storedMembers, storedExpenses, parsedParams);
  if (!members.length) return null;

  // Chosen from the stored incomes, so that a scenario never changes whose ages the plan counts in.
  const primaryId = primaryMemberOf(storedMembers, household.primaryMemberId)?.id;
  const primaryMember = (members.find((m: any) => m.id === primaryId) ?? members[0]) as any;

  if (!primaryMember) return null;

  const p = parsedParams ?? {};
  const currentAge = ageOn(primaryMember.dateOfBirth, today);
  const currentYear = today.getFullYear();
  const accounts = household.accounts ?? [];
  const memberIds = members.map((m: any) => m.id).filter(Boolean);
  const jointOwnerIds = jointOwnerIdsOf(members, today);

  const buckets = bucketAccounts(accounts);
  const { rrsp, tfsa, nonReg, cash: cashBal } = buckets.balances;
  const { rrsp: rrspRate, tfsa: tfsaRate, nonReg: nonRegRate, cash: cashRate } = buckets.returnRates;

  const tfsaRoom = knownTfsaRoom(members, today);
  const nonRegCost = knownCostBasis(buckets.accounts.nonReg);
  // The scenario's own rate comes first (0 means none), and a tax allowance already covers this tax.
  // Otherwise an account that a loan bought keeps its own rate, and the rest share theirs.
  const ownYields = p.nonRegIncomeYield == null && !p.nonRegTaxDragRate;
  const liabilities = toLiabilityEntries(household.liabilities, {
    accounts: buckets.accounts.nonReg, loanPlans: p.loanPlans, ownYields,
  });
  const boughtWithLoans = new Set(
    (liabilities ?? []).some((l) => l.investment)
      ? (household.liabilities ?? []).filter((l) => Number(l.balance) > 0).map((l) => l.investmentAccountId)
      : [],
  );
  const nonRegIncomeYield = ownYields
    ? knownIncomeYield(buckets.accounts.nonReg.filter((a: any) => !boughtWithLoans.has(a.id)))
    : p.nonRegIncomeYield;

  const defaultsUsed: ProjectionDefaultName[] = [];
  const orDefault = <K extends ProjectionDefaultName>(name: K, value: any) => {
    if (value != null && value !== '') return value;
    defaultsUsed.push(name);
    return PROJECTION_DEFAULTS[name];
  };

  const ENGINE_EXCLUDED = new Set(['CPP', 'OAS']);
  const incomeSources = members.flatMap((m: any) =>
    (m.incomeSources ?? [])
      .filter((src: any) => !ENGINE_EXCLUDED.has(src.type))
      .map((src: any) => ({
        type: src.type as string | undefined,
        annualAmount: src.annualAmount as number,
        startAge: src.startAge as number | undefined,
        endAge: src.endAge as number | undefined,
        indexToInflation: src.indexToInflation !== false,
      })),
  );

  const timelineYears = new Set<number>([currentYear]);
  for (const account of accounts) {
    for (const h of account.taxAttributionHistory ?? []) {
      if (Number.isFinite(h.effectiveYear)) timelineYears.add(h.effectiveYear);
    }
  }

  const rrspLike = (a: any) => engineBucketOf(a.type) === 'rrsp';
  const tfsaLike = (a: any) => engineBucketOf(a.type) === 'tfsa';
  const nonRegLike = (a: any) => engineBucketOf(a.type) === 'nonReg';
  const cashLike = (a: any) => engineBucketOf(a.type) === 'cash';

  const memberTypeShareTimeline = [...timelineYears]
    .sort((a, b) => a - b)
    .flatMap((year) => {
      const typeBalances = {
        rrsp: accounts.filter(rrspLike).reduce((s: number, a: any) => s + (a.balance ?? 0), 0),
        tfsa: accounts.filter(tfsaLike).reduce((s: number, a: any) => s + (a.balance ?? 0), 0),
        nonReg: accounts.filter(nonRegLike).reduce((s: number, a: any) => s + (a.balance ?? 0), 0),
        cash: accounts.filter(cashLike).reduce((s: number, a: any) => s + (a.balance ?? 0), 0),
      };

      const totalsByMember = Object.fromEntries(
        memberIds.map((id) => [id, { rrsp: 0, tfsa: 0, nonReg: 0, cash: 0 }]),
      ) as Record<string, { rrsp: number; tfsa: number; nonReg: number; cash: number }>;

      for (const account of accounts) {
        const shares = resolveAccountSharesForYear(account, year, memberIds, jointOwnerIds);
        for (const id of memberIds) {
          const weighted = (account.balance ?? 0) * (shares[id] ?? 0);
          if (rrspLike(account)) totalsByMember[id].rrsp += weighted;
          if (tfsaLike(account)) totalsByMember[id].tfsa += weighted;
          if (nonRegLike(account)) totalsByMember[id].nonReg += weighted;
          if (cashLike(account)) totalsByMember[id].cash += weighted;
        }
      }

      // A type with no balance yet is split evenly among the adults.
      const evenShare = (id: string) =>
        jointOwnerIds.includes(id) ? 1 / jointOwnerIds.length : 0;
      return members.map((m: any) => ({
        effectiveYear: year,
        memberId: m.id,
        memberName: m.name,
        province: m.province,
        rrspShare: typeBalances.rrsp > 0 ? totalsByMember[m.id].rrsp / typeBalances.rrsp : evenShare(m.id),
        tfsaShare: typeBalances.tfsa > 0 ? totalsByMember[m.id].tfsa / typeBalances.tfsa : evenShare(m.id),
        nonRegShare: typeBalances.nonReg > 0 ? totalsByMember[m.id].nonReg / typeBalances.nonReg : evenShare(m.id),
        cashShare: typeBalances.cash > 0 ? totalsByMember[m.id].cash / typeBalances.cash : evenShare(m.id),
      }));
    });

  const expenseEntries =
    expenseItems && expenseItems.length > 0
      ? expenseItems.map((e) => ({
          annualAmount: e.annualAmount,
          ...(e.startAge != null ? { startAge: e.startAge } : {}),
          ...(e.endAge != null ? { endAge: e.endAge } : {}),
          indexToInflation: e.indexToInflation !== false,
        }))
      : undefined;

  const input = {
    currentAge,
    endAge: orDefault('lifeExpectancy', p.lifeExpectancy),
    province: orDefault('province', primaryMember.province),
    employmentIncome: 0,
    incomeSources,
    ...buildMemberPayload(members, primaryMember.id, today),
    memberTypeShareTimeline,
    retirementAge: orDefault('retirementAge', p.retirementAge),
    annualExpenses:
      expenseItems && expenseItems.length > 0
        ? expenseItems.reduce((s, e) => s + e.annualAmount, 0)
        : orDefault('annualExpenses', p.annualExpenses),
    expenseEntries,
    ...(p.retirementIncome != null ? { retirementIncome: p.retirementIncome } : {}),
    liabilities,
    inflationRate: orDefault('inflationRate', p.inflationRate),
    nominalReturnRate: orDefault('expectedReturnRate', p.expectedReturnRate),
    cppStartAge: orDefault('cppStartAge', p.cppStartAge),
    oasStartAge: orDefault('oasStartAge', p.oasStartAge),
    rrspBalance: rrsp,
    tfsaBalance: tfsa,
    nonRegBalance: nonReg,
    cashBalance: cashBal,
    rrspContribution: buckets.contributions.rrsp,
    tfsaContribution: buckets.contributions.tfsa,
    ...(tfsaRoom ? { tfsaRoom } : {}),
    nonRegContribution: Math.max(0, buckets.contributions.nonReg),
    ...(nonRegCost != null ? { nonRegInitialAcb: nonRegCost } : {}),
    rrifConversionAge: p.rrifStartAge ?? 71,
    nonRegTaxDragRate: p.nonRegTaxDragRate ?? 0,
    investSurplus: p.investSurplus ?? false,
    cashSavingsRate: cashRate ?? p.cashSavingsRate ?? 0.025,
    ...(rrspRate != null ? { rrspReturnRate: rrspRate } : {}),
    ...(tfsaRate != null ? { tfsaReturnRate: tfsaRate } : {}),
    ...(nonRegRate != null ? { nonRegReturnRate: nonRegRate } : {}),
    ...(p.glidePathSteps?.length ? { glidePathSteps: p.glidePathSteps } : {}),
    ...(p.spendingPhases?.length ? { spendingPhases: p.spendingPhases } : {}),
    ...(p.provinceChanges?.length ? { provinceChanges: p.provinceChanges } : {}),
    flexSpendingEnabled: p.flexSpending ?? false,
    ...(p.flexFloor != null ? { flexSpendingFloor: p.flexFloor } : {}),
    ...(p.flexCeiling != null ? { flexSpendingCeiling: p.flexCeiling } : {}),
    ...spendingRulesOf(p.spendingRules),
    withdrawalStrategy: p.withdrawalStrategy ?? 'oas-optimized',
    ...(p.withdrawalStrategy === 'custom' && p.withdrawalOrder?.length
      ? { withdrawalOrder: p.withdrawalOrder }
      : {}),
    ...(nonRegIncomeYield ? { nonRegIncomeYield } : {}),
    properties: toPropertyEntries(household.realEstateProperties),
    ...(p.survivorCase ? { survivorCase: p.survivorCase } : {}),
  } as CashFlowInput;
  return { input, excludedAccounts: buckets.excluded, primaryMemberId: primaryMember.id, defaultsUsed };
}

/** The engine input alone, for callers that only need the payload. */
export function buildProjectionPayload(
  household: ProjectionHousehold,
  parsedParams: Record<string, any> | null | undefined,
  expenseItems?: ProjectionExpense[] | null,
  options: { today?: Date } = {},
): CashFlowInput | null {
  return buildHouseholdProjection(household, parsedParams, expenseItems, options)?.input ?? null;
}

/** Scenario parameters are stored as a JSON string; an unreadable one means defaults. */
export function parseScenarioParameters(raw: unknown): Record<string, any> {
  if (raw == null) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? (raw as Record<string, any>) : {};
}
