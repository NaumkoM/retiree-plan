import { Controller, Post, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ProjectionsService } from './projections.service';
import { HouseholdProjectionService, type HistoricalQuestion, type HouseholdQuestion } from './household-projection.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { cashFlowInputSchema, monteCarloInputSchema } from '@retiree-plan/shared';
import { checkProjectionInput } from './projection-contract';

@Controller('projections')
@UseGuards(AuthGuard('jwt'))
export class ProjectionsController {
  constructor(
    private projectionsService: ProjectionsService,
    private householdProjections: HouseholdProjectionService,
  ) {}

  /**
   * Run a household's own plan: the server builds the engine input from the stored
   * household, its expenses and the scenario (first scenario when none is named).
   * Returns the input it ran, the yearly projection and any balances left out.
   * `survivorCase` asks what happens if one adult dies early, and `changes` runs the
   * scenario with other parameters, such as an earlier retirement (ADR 0018); nothing is stored.
   */
  @Post('household/:householdId/cash-flow')
  runHouseholdProjection(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: HouseholdQuestion = {},
  ) {
    return this.householdProjections.cashFlow(householdId, user.id, body ?? {});
  }

  /** Monte Carlo on a household's own plan; volatility comes from the scenario. */
  @Post('household/:householdId/monte-carlo')
  runHouseholdMonteCarlo(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: HouseholdQuestion & { trials?: number; seed?: number } = {},
  ) {
    return this.householdProjections.monteCarlo(householdId, user.id, body ?? {});
  }

  /** Readiness score of a household's own plan; `seed` makes it repeatable. */
  @Post('household/:householdId/readiness-score')
  scoreHouseholdReadiness(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: HouseholdQuestion & { seed?: number } = {},
  ) {
    return this.householdProjections.readinessScore(householdId, user.id, body ?? {});
  }

  /**
   * The changes that would improve a household's own plan most, best first. `accepted` holds
   * the ids of moves already taken; the rest are measured on top of them (ADR 0011).
   */
  @Post('household/:householdId/next-moves')
  findHouseholdNextMoves(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string; accepted?: unknown } = {},
  ) {
    return this.householdProjections.nextMoves(householdId, user.id, body ?? {});
  }

  /**
   * The most a household can spend each year of retirement without running out, for level
   * spending and for more early on, keeping `leaveBehind` (today's dollars) at the end.
   */
  @Post('household/:householdId/max-spending')
  findHouseholdMaxSpending(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string; leaveBehind?: unknown } = {},
  ) {
    return this.householdProjections.maxSpending(householdId, user.id, body ?? {});
  }

  /**
   * The highest income after tax, the same in today's dollars in every retirement year, that lasts
   * in `chance` of the market trials (ADR 0020). It includes debt payments; with `debtPayments`
   * 'on-top' it is what is left after them, which is how to compare `changes.loanPlans` (ADR 0021).
   */
  @Post('household/:householdId/level-income')
  findHouseholdLevelIncome(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string; changes?: unknown; chance?: unknown; trials?: number; debtPayments?: unknown } = {},
  ) {
    return this.householdProjections.levelIncome(householdId, user.id, body ?? {});
  }

  /** Which of a household's goals its own plan can pay for, in priority order (ADR 0013). */
  @Post('household/:householdId/goals')
  fundHouseholdGoals(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string } = {},
  ) {
    return this.householdProjections.goals(householdId, user.id, body?.scenarioId);
  }

  /**
   * What the plan comes to at each retirement age of the member it is built around, from
   * `minAge` to `maxAge`, in today's dollars. Everyone else keeps their own age.
   */
  @Post('household/:householdId/retirement-ages')
  compareHouseholdRetirementAges(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string; minAge?: unknown; maxAge?: unknown; endAge?: unknown } = {},
  ) {
    return this.householdProjections.retirementAges(householdId, user.id, body ?? {});
  }

  /** Retires a household's own plan into each past market on record. */
  @Post('household/:householdId/backtest')
  backtestHousehold(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string } = {},
  ) {
    return this.householdProjections.backtest(householdId, user.id, body?.scenarioId);
  }

  /** The plan's own withdrawals, cut or raised as savings fall or grow (Guyton-Klinger). */
  @Post('household/:householdId/guardrails')
  runHouseholdGuardrails(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string } = {},
  ) {
    return this.householdProjections.guardrails(householdId, user.id, body?.scenarioId);
  }

  /** How often the plan is paid for with other retirement spending and another share of stocks. */
  @Post('household/:householdId/success-with')
  runHouseholdSuccessWith(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string; equityFraction?: unknown; spendingShare?: unknown } = {},
  ) {
    return this.householdProjections.successWith(householdId, user.id, body ?? {});
  }

  /** Runs a household's own plan through years drawn at random from real market history. */
  @Post('household/:householdId/historical-scenarios')
  runHouseholdHistoricalScenarios(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: HistoricalQuestion = {},
  ) {
    return this.householdProjections.historicalScenarios(householdId, user.id, body ?? {});
  }

  /** The engine input the server would run for a household, without running it. */
  @Post('household/:householdId/input')
  async householdProjectionInput(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string } = {},
  ) {
    const built = await this.householdProjections.build(householdId, user.id, body?.scenarioId);
    return { scenario: built.scenario, excludedAccounts: built.excludedAccounts, input: built.input };
  }

  @Post('cash-flow')
  runProjection(@Body() body: unknown) {
    return this.projectionsService.runProjection(checkProjectionInput(cashFlowInputSchema, body));
  }

  @Post('monte-carlo')
  runMonteCarlo(@Body() body: any) {
    // Accept both naming conventions from the frontend
    const normalized = {
      ...body,
      // Core field aliases
      endAge: body.endAge ?? body.lifeExpectancy ?? 100,
      annualExpenses: body.annualExpenses ?? body.annualExpensesInRetirement ?? 60_000,
      employmentIncome: body.employmentIncome ?? body.annualIncome ?? 0,
      nominalReturnRate: body.nominalReturnRate ?? body.expectedReturn ?? 0.06,
      // Government benefit defaults
      cppStartAge: body.cppStartAge ?? 65,
      oasStartAge: body.oasStartAge ?? 65,
      province: body.province ?? 'ON',
      // Simulation params
      stdDevReturn: body.stdDevReturn ?? body.volatility ?? 0.12,
      trials: body.trials ?? body.numSimulations ?? 1000,
    };
    return this.projectionsService.runMonteCarlo(checkProjectionInput(monteCarloInputSchema, normalized));
  }

  @Post('estate')
  runEstate(@Body() body: any) {
    return this.projectionsService.runEstateCalculation(body);
  }

  @Post('estate/strategies')
  runLegacyStrategies(@Body() body: any) {
    return this.projectionsService.runLegacyStrategies(body);
  }

  @Post('insights')
  generateInsights(@Body() body: any) {
    return this.projectionsService.generateInsights(body);
  }
}
