import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  buildHouseholdProjection,
  parseScenarioParameters,
  type HouseholdProjection,
} from '@retiree-plan/finance-engine';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectionsService } from './projections.service';

/** A household's projection input for one scenario, with what it was built from. */
export interface BuiltHouseholdProjection extends HouseholdProjection {
  scenario: { id: string; name: string } | null;
  parameters: Record<string, any>;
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

function clampTrials(trials: number | undefined): number {
  if (trials == null || !Number.isFinite(trials)) return 1000;
  return Math.min(10_000, Math.max(100, Math.round(trials)));
}
