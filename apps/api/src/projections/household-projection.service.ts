import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  backtestPlan,
  buildHouseholdProjection,
  compareRetirementAges,
  levelIncomeSearch,
  findMaxSpending,
  findNextMoves,
  fundGoals,
  guardrailsOnPlan,
  inTodaysDollars,
  parseScenarioParameters,
  successWith,
  UnknownMoveError,
  withPlanChanges,
  type HouseholdProjection,
  type LevelIncomeOptions,
} from '@retiree-plan/finance-engine';
import { planChangesSchema, survivorCaseSchema, type PlanChanges } from '@retiree-plan/shared';
import { PrismaService } from '../prisma/prisma.service';
import { checkProjectionInput } from './projection-contract';
import { ProjectionsService } from './projections.service';
import { RecentAnswers } from './recent-answers';
import { waitingRoom } from './waiting-room';

/**
 * One question about the stored plan: which scenario, what this run alone changes in it, and
 * optionally one adult dying early.
 */
export interface HouseholdQuestion {
  scenarioId?: string | null;
  changes?: unknown;
  survivorCase?: unknown;
}

/** A run through market history: what the savings are taken to hold, and how many trials. */
export interface HistoricalQuestion {
  scenarioId?: string;
  equityAsset?: string;
  bondAsset?: string;
  equityFraction?: unknown;
  trials?: number;
  label?: string;
}

/** A household's projection input for one scenario, with what it was built from. */
export interface BuiltHouseholdProjection extends HouseholdProjection {
  scenario: { id: string; name: string } | null;
  parameters: Record<string, any>;
  /** TFSA room of each member who has entered it, by member id. */
  tfsaRoom: Record<string, number>;
}

/**
 * Runs a household's own plan on the server: loads the stored household, its expenses
 * and a scenario, builds the engine input with the shared builder, and runs it. The web
 * pages and outside callers (such as Evergreen) get the same numbers from the same path.
 */
@Injectable()
export class HouseholdProjectionService {
  private readonly recent = new RecentAnswers();

  constructor(
    private prisma: PrismaService,
    private projections: ProjectionsService,
  ) {}

  async build(
    householdId: string,
    userId: string,
    scenarioId?: string | null,
    changes?: PlanChanges,
  ): Promise<BuiltHouseholdProjection> {
    const household = await this.prisma.household.findFirst({
      where: { id: householdId, userId },
      include: {
        members: { include: { incomeSources: true } },
        accounts: { include: { taxAttributionHistory: { orderBy: { effectiveYear: 'asc' } } } },
        liabilities: { orderBy: { createdAt: 'asc' } },
        realEstateProperties: { orderBy: { createdAt: 'asc' } },
        scenarios: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!household) throw new NotFoundException('Household not found');

    let scenario: { id: string; name: string; parameters: string } | null = null;
    if (scenarioId) {
      scenario = household.scenarios.find((s) => s.id === scenarioId) ?? null;
      if (!scenario) throw new NotFoundException('Scenario not found in this household');
    } else {
      scenario = household.scenarios[0] ?? null;
    }
    const stored = parseScenarioParameters(scenario?.parameters);
    const parameters = changes ? withPlanChanges(stored, changes) : stored;

    const expenses = await this.prisma.expense.findMany({
      where: { householdId },
      orderBy: { category: 'asc' },
    });
    if (changes) refuseUnknownRecords(changes, household.members, expenses, household.liabilities);

    const built = buildHouseholdProjection(household, parameters, expenses);
    if (!built) throw new BadRequestException('Add at least one household member before running a projection.');
    return {
      ...built,
      scenario: scenario ? { id: scenario.id, name: scenario.name } : null,
      parameters,
      tfsaRoom: Object.fromEntries(
        household.members.flatMap((m) => (m.tfsaContributionRoom != null ? [[m.id, m.tfsaContributionRoom]] : [])),
      ),
    };
  }

  /** The stored plan with the question's own changes and early death, if it has any. Nothing is stored. */
  private async ask(householdId: string, userId: string, question: HouseholdQuestion) {
    const changes = question.changes == null ? undefined : checkProjectionInput(planChangesSchema, question.changes);
    const built = { ...(await this.build(householdId, userId, question.scenarioId, changes)), changes: changes ?? null };
    if (question.survivorCase == null) return built;
    const survivorCase = checkProjectionInput(survivorCaseSchema, question.survivorCase);
    if (!built.input.members?.some((member) => member.id === survivorCase.memberId)) {
      throw new BadRequestException('survivorCase names someone who is not in this household.');
    }
    return { ...built, input: { ...built.input, survivorCase } };
  }

  async cashFlow(householdId: string, userId: string, question: HouseholdQuestion = {}) {
    const built = await this.ask(householdId, userId, question);
    return {
      scenario: built.scenario,
      excludedAccounts: built.excludedAccounts,
      primaryMemberId: built.primaryMemberId,
      defaultsUsed: built.defaultsUsed,
      changes: built.changes,
      input: built.input,
      years: this.projections.runProjection(built.input),
    };
  }

  /** The changes that would improve the plan most, measured on top of the accepted ones. */
  async nextMoves(
    householdId: string,
    userId: string,
    options: { scenarioId?: string | null; accepted?: unknown } = {},
  ) {
    const accepted = options.accepted ?? [];
    if (!Array.isArray(accepted) || accepted.length > MAX_ACCEPTED_MOVES || accepted.some((id) => typeof id !== 'string')) {
      throw new BadRequestException(`accepted must be a list of at most ${MAX_ACCEPTED_MOVES} move ids.`);
    }
    const built = await this.build(householdId, userId, options.scenarioId);
    try {
      return {
        scenario: built.scenario,
        excludedAccounts: built.excludedAccounts,
        ...findNextMoves(built.input, { accepted, tfsaRoom: built.tfsaRoom }),
      };
    } catch (error) {
      if (error instanceof UnknownMoveError) {
        throw new BadRequestException('An accepted move no longer fits this plan. Start over to see the current moves.');
      }
      throw error;
    }
  }

  /** The most the household can spend in retirement without running out. */
  async maxSpending(
    householdId: string,
    userId: string,
    options: { scenarioId?: string | null; leaveBehind?: unknown } = {},
  ) {
    const leaveBehind = options.leaveBehind ?? 0;
    if (typeof leaveBehind !== 'number' || !Number.isFinite(leaveBehind) || leaveBehind < 0) {
      throw new BadRequestException('leaveBehind must be an amount of zero or more.');
    }
    const built = await this.build(householdId, userId, options.scenarioId);
    return {
      scenario: built.scenario,
      excludedAccounts: built.excludedAccounts,
      ...findMaxSpending(built.input, { leaveBehind }),
    };
  }

  /**
   * The highest level retirement income that lasts in `chance` of the market trials. It includes
   * debt payments, unless `debtPayments` is 'on-top'.
   */
  async levelIncome(
    householdId: string,
    userId: string,
    options: HouseholdQuestion & { chance?: unknown; trials?: number; debtPayments?: unknown } = {},
  ) {
    const chance = within('chance', options.chance ?? 0.95, 0.5, 0.99);
    const debtPayments = options.debtPayments ?? 'included';
    if (debtPayments !== 'included' && debtPayments !== 'on-top') {
      throw new BadRequestException("debtPayments must be 'included' or 'on-top'.");
    }
    const built = await this.ask(householdId, userId, options);
    const search: LevelIncomeOptions = {
      chance,
      debtPayments,
      ...(options.trials != null ? { trials: clampTrials(options.trials) } : {}),
      stdDevReturn: built.parameters.volatility ?? 0.12,
    };
    const answer = await this.recent.get(['level-income', built.input, search], async () => {
      const steps = levelIncomeSearch(built.input, search);
      let step = steps.next();
      while (!step.done) {
        // This takes many seconds, so it steps aside while anything else is being answered.
        await waitingRoom.quiet();
        step = steps.next();
      }
      return step.value;
    });
    return {
      scenario: built.scenario,
      excludedAccounts: built.excludedAccounts,
      primaryMemberId: built.primaryMemberId,
      changes: built.changes,
      withdrawalStrategy: built.input.withdrawalStrategy,
      ...answer,
    };
  }

  /** Which of the household's goals its plan can pay for, taken in priority order. */
  async goals(householdId: string, userId: string, scenarioId?: string | null) {
    // Building the plan first is what checks that the household is this user's.
    const built = await this.build(householdId, userId, scenarioId);
    const goals = await this.prisma.goal.findMany({ where: { householdId }, orderBy: { createdAt: 'asc' } });
    return { scenario: built.scenario, excludedAccounts: built.excludedAccounts, ...fundGoals(built.input, goals) };
  }

  async monteCarlo(
    householdId: string,
    userId: string,
    options: HouseholdQuestion & { trials?: number; seed?: number } = {},
  ) {
    const built = await this.ask(householdId, userId, options);
    const question = {
      ...built.input,
      stdDevReturn: built.parameters.volatility ?? 0.12,
      trials: clampTrials(options.trials),
      ...(options.seed != null ? { seed: options.seed } : {}),
    } as any;
    const result = await this.recent.get(['monte-carlo', question], () => this.projections.runMonteCarlo(question));
    return { scenario: built.scenario, excludedAccounts: built.excludedAccounts, inflationRate: built.input.inflationRate, ...result };
  }

  /** The readiness score of the stored plan; a seed makes its market trials repeatable. */
  async readinessScore(
    householdId: string,
    userId: string,
    options: HouseholdQuestion & { seed?: number } = {},
  ) {
    const built = await this.ask(householdId, userId, options);
    const score = this.projections.computeReadinessScore({
      ...built.input,
      stdDevReturn: built.parameters.volatility ?? 0.12,
      ...(options.seed != null ? { seed: options.seed } : {}),
    } as any);
    return { scenario: built.scenario, excludedAccounts: built.excludedAccounts, ...score };
  }

  /** What the plan comes to at each retirement age of the member it is built around. */
  async retirementAges(
    householdId: string,
    userId: string,
    options: { scenarioId?: string | null; minAge?: unknown; maxAge?: unknown; endAge?: unknown } = {},
  ) {
    const built = await this.build(householdId, userId, options.scenarioId);
    const { currentAge } = built.input;
    const endAge = wholeAge('endAge', options.endAge ?? built.input.endAge, currentAge + 1);
    const from = Math.max(currentAge, wholeAge('minAge', options.minAge ?? currentAge + 1, 0));
    const to = Math.min(endAge, wholeAge('maxAge', options.maxAge ?? 72, from));
    const plan = { ...built.input, endAge };
    return {
      scenario: built.scenario,
      excludedAccounts: built.excludedAccounts,
      primaryMemberId: built.primaryMemberId,
      plannedAge: built.input.retirementAge,
      ages: compareRetirementAges(plan, built.primaryMemberId, Array.from({ length: to - from + 1 }, (_, i) => from + i)),
    };
  }

  async backtest(householdId: string, userId: string, scenarioId?: string | null) {
    const built = await this.build(householdId, userId, scenarioId);
    const equityFraction = built.parameters.equityFraction ?? 0.6;
    const historicalReturns = await this.projections.historicalReturns();
    return {
      scenario: built.scenario,
      excludedAccounts: built.excludedAccounts,
      equityFraction,
      ...backtestPlan(built.input, { historicalReturns, equityFraction }),
    };
  }

  async guardrails(householdId: string, userId: string, scenarioId?: string | null) {
    const built = await this.build(householdId, userId, scenarioId);
    return {
      scenario: built.scenario,
      excludedAccounts: built.excludedAccounts,
      ...guardrailsOnPlan(built.input, { stdDevReturn: built.parameters.volatility ?? 0.12 }),
    };
  }

  async successWith(
    householdId: string,
    userId: string,
    options: { scenarioId?: string | null; equityFraction?: unknown; spendingShare?: unknown } = {},
  ) {
    const equityFraction = within('equityFraction', options.equityFraction ?? 0.6, 0, 1);
    const spendingShare = within('spendingShare', options.spendingShare ?? 1, 0, 5);
    const built = await this.build(householdId, userId, options.scenarioId);
    return { scenario: built.scenario, successRate: successWith(built.input, { equityFraction, spendingShare }) };
  }

  /** Percentiles come back in today's dollars. */
  async historicalScenarios(householdId: string, userId: string, options: HistoricalQuestion = {}) {
    const equityFraction = within('equityFraction', options.equityFraction ?? 0.6, 0, 1);
    const built = await this.build(householdId, userId, options.scenarioId);
    const result = await this.projections.runHistoricalBootstrap({
      ...built.input,
      trials: clampTrials(options.trials ?? 500),
      equityFraction,
      equityAsset: options.equityAsset,
      bondAsset: options.bondAsset,
      label: options.label,
    });
    return {
      scenario: built.scenario,
      excludedAccounts: built.excludedAccounts,
      ...result,
      percentilesByYear: inTodaysDollars(result.percentilesByYear, built.input.inflationRate),
    };
  }
}

/** An id that is not in the plan would change nothing, so the answer would not be the one asked for. */
function refuseUnknownRecords(
  changes: PlanChanges,
  members: { id: string; incomeSources: { id: string }[] }[],
  expenses: { id: string }[],
  debts: { id: string; investmentAccountId?: string | null }[],
) {
  const people = new Set(members.map((m) => m.id));
  if (Object.keys({ ...changes.memberRetirementAges, ...changes.memberBenefitStarts }).some((id) => !people.has(id))) {
    throw new BadRequestException('changes names someone who is not in this household.');
  }
  const records = new Set([...members.flatMap((m) => m.incomeSources), ...expenses].map((record) => record.id));
  if (Object.keys(changes.recordChanges ?? {}).some((id) => !records.has(id))) {
    throw new BadRequestException('changes names an income or expense that is not in this household.');
  }
  for (const [id, plan] of Object.entries(changes.loanPlans ?? {})) {
    const debt = debts.find((d) => d.id === id);
    if (!debt) throw new BadRequestException('changes names a debt that is not in this household.');
    if (!debt.investmentAccountId && (plan.payouts || plan.whenSold || plan.sell)) {
      throw new BadRequestException('Link the debt to the account it bought before choosing what happens to that account.');
    }
  }
}

function within(name: string, value: unknown, least: number, most: number): number {
  if (typeof value !== 'number' || !(value >= least && value <= most)) {
    throw new BadRequestException(`${name} must be a number from ${least} to ${most}.`);
  }
  return value;
}

function wholeAge(name: string, value: unknown, least: number): number {
  if (!Number.isInteger(value)) throw new BadRequestException(`${name} must be a whole age.`);
  return within(name, value, least, 120);
}

const MAX_ACCEPTED_MOVES = 50;

function clampTrials(trials: number | undefined): number {
  if (trials == null || !Number.isFinite(trials)) return 1000;
  return Math.min(10_000, Math.max(100, Math.round(trials)));
}
