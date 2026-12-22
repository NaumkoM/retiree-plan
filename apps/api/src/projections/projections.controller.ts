import { Controller, Post, Body, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ProjectionsService } from './projections.service';
import { HouseholdProjectionService, type HouseholdQuestion } from './household-projection.service';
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
   * `survivorCase` asks what happens if one adult dies early; nothing is stored.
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

  /** Which of a household's goals its own plan can pay for, in priority order (ADR 0013). */
  @Post('household/:householdId/goals')
  fundHouseholdGoals(
    @CurrentUser() user: { id: string },
    @Param('householdId') householdId: string,
    @Body() body: { scenarioId?: string } = {},
  ) {
    return this.householdProjections.goals(householdId, user.id, body?.scenarioId);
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
      endAge: body.endAge ?? body.lifeExpectancy ?? 90,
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

  @Post('backtest')
  runBacktest(@Body() body: any) {
    return this.projectionsService.runBacktest(body);
  }

  @Post('guyton-klinger')
  runGuytonKlinger(@Body() body: any) {
    const normalized = {
      ...body,
      stdDevReturn: body.stdDevReturn ?? body.volatility ?? 0.12,
    };
    const result = this.projectionsService.runGKSimulation(normalized);
    // Normalise response to match frontend expectations
    return {
      ...result,
      portfolioSurvived: result.finalPortfolio > 0,
      initialWithdrawal: body.initialWithdrawal ?? 0,
      totalWithdrawn: result.totalWithdrawals,
      years: result.years.map((y: any, i: number) => ({
        ...y,
        portfolioBalance: y.portfolioValue ?? y.portfolioBalance ?? 0,
        age: body.retirementAge != null ? body.retirementAge + i : undefined,
      })),
    };
  }

  @Post('estate')
  runEstate(@Body() body: any) {
    return this.projectionsService.runEstateCalculation(body);
  }

  @Post('estate/strategies')
  runLegacyStrategies(@Body() body: any) {
    return this.projectionsService.runLegacyStrategies(body);
  }

  @Post('readiness-score')
  computeReadinessScore(@Body() body: any) {
    return this.projectionsService.computeReadinessScore(body);
  }

  @Post('historical-scenarios')
  runHistoricalScenarios(@Body() body: any) {
    const normalized = {
      ...body,
      endAge: body.endAge ?? body.lifeExpectancy ?? 90,
      annualExpenses: body.annualExpenses ?? body.annualExpensesInRetirement ?? 60_000,
      employmentIncome: body.employmentIncome ?? body.annualIncome ?? 0,
      nominalReturnRate: body.nominalReturnRate ?? body.expectedReturn ?? 0.06,
      cppStartAge: body.cppStartAge ?? 65,
      oasStartAge: body.oasStartAge ?? 65,
      province: body.province ?? 'ON',
      trials: body.trials ?? 500,
      equityFraction: body.equityFraction ?? 0.6,
      equityAsset: body.equityAsset ?? 'TSX',
      bondAsset: body.bondAsset ?? 'CA_BOND',
      label: body.label,
    };
    return this.projectionsService.runHistoricalBootstrap(normalized);
  }

  @Post('insights')
  generateInsights(@Body() body: any) {
    return this.projectionsService.generateInsights(body);
  }
}
