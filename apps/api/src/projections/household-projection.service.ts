import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  buildHouseholdProjection,
  findMaxSpending,
  findNextMoves,
  fundGoals,
  parseScenarioParameters,
  UnknownMoveError,
  type HouseholdProjection,
} from '@retiree-plan/finance-engine';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectionsService } from './projections.service';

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
  constructor(
    private prisma: PrismaService,
    private projections: ProjectionsService,
  ) {}

  async build(householdId: string, userId: string, scenarioId?: string | null): Promise<BuiltHouseholdProjection> {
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
    const parameters = parseScenarioParameters(scenario?.parameters);

    const expenses = await this.prisma.expense.findMany({
      where: { householdId },
      orderBy: { category: 'asc' },
    });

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

  async cashFlow(householdId: string, userId: string, scenarioId?: string | null) {
    const built = await this.build(householdId, userId, scenarioId);
    return {
      scenario: built.scenario,
      excludedAccounts: built.excludedAccounts,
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
    options: { scenarioId?: string | null; trials?: number; seed?: number } = {},
  ) {
    const built = await this.build(householdId, userId, options.scenarioId);
    const result = this.projections.runMonteCarlo({
      ...built.input,
      stdDevReturn: built.parameters.volatility ?? 0.12,
      trials: clampTrials(options.trials),
      ...(options.seed != null ? { seed: options.seed } : {}),
    } as any);
    return { scenario: built.scenario, excludedAccounts: built.excludedAccounts, ...result };
  }
}

const MAX_ACCEPTED_MOVES = 50;

function clampTrials(trials: number | undefined): number {
  if (trials == null || !Number.isFinite(trials)) return 1000;
  return Math.min(10_000, Math.max(100, Math.round(trials)));
}
