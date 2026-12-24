import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { buildProjectionPayload } from '@retiree-plan/finance-engine';
import { ProjectionsService } from './projections.service';
import { HouseholdProjectionService } from './household-projection.service';

const household = {
  id: 'h1',
  userId: 'u1',
  members: [
    { id: 'm1', name: 'Alex', province: 'ON', dateOfBirth: new Date('1975-06-01'), retirementAge: 62,
      incomeSources: [{ type: 'EMPLOYMENT', annualAmount: 120_000, startAge: null, endAge: 62, indexToInflation: true }] },
    { id: 'm2', name: 'Sam', province: 'ON', dateOfBirth: new Date('1977-02-01'), retirementAge: 60,
      incomeSources: [{ type: 'EMPLOYMENT', annualAmount: 80_000, startAge: null, endAge: 60, indexToInflation: true }] },
  ],
  accounts: [
    { id: 'a1', name: 'RRSP', type: 'RRSP', balance: 200_000, annualContribution: 10_000, taxAttributionHistory: [] },
    { id: 'a2', name: 'LIRA', type: 'LIRA', balance: 50_000, taxAttributionHistory: [] },
    { id: 'a3', name: 'Kids RESP', type: 'RESP', balance: 30_000, taxAttributionHistory: [] },
  ],
  liabilities: [{ name: 'Mortgage', balance: 300_000, interestRate: 0.05, annualPayment: 24_000 }],
  scenarios: [
    { id: 's1', name: 'Base', parameters: JSON.stringify({ retirementAge: 62, lifeExpectancy: 92, volatility: 0.1 }) },
    { id: 's2', name: 'Early', parameters: '{"retirementAge": 58}' },
  ],
};
const expenses = [{ annualAmount: 70_000, startAge: null, endAge: null, indexToInflation: true }];

const goals = [
  { id: 'g1', name: 'Trip', targetAmount: 10_000, targetAge: 63, priority: 'discretionary', category: 'lifestyle' },
  { id: 'g2', name: 'Roof', targetAmount: 15_000, targetAge: 60, priority: 'essential', category: 'purchase' },
];

const past = Array.from({ length: 55 }, (_, i) => ({ year: 1970 + i, returnRate: 0.05 + 0.1 * Math.sin(i) }));

function service(found: any = household) {
  const prisma = {
    household: { findFirst: vi.fn(async ({ where }: any) => (where.userId === 'u1' ? found : null)) },
    expense: { findMany: vi.fn(async () => expenses) },
    goal: { findMany: vi.fn(async () => goals) },
    historicalReturn: { findMany: vi.fn(async () => ['TSX', 'CA_BOND'].flatMap((asset) => past.map((r) => ({ asset, ...r })))) },
  } as any;
  const market = { getStoredReturns: vi.fn(async () => past) } as any;
  return new HouseholdProjectionService(prisma, new ProjectionsService(prisma, market));
}

describe('HouseholdProjectionService', () => {
  it('builds the same input the web pages build from the same household', async () => {
    const built = await service().build('h1', 'u1', 's1');
    const fromPage = buildProjectionPayload(household as any, JSON.parse(household.scenarios[0].parameters), expenses);
    expect(built.input).toEqual(fromPage);
  });

  it('sends both members, debts and counted LIRA, and reports the RESP it leaves out', async () => {
    const { input, excludedAccounts, scenario } = await service().build('h1', 'u1');
    expect(scenario).toEqual({ id: 's1', name: 'Base' });
    expect(input.members).toHaveLength(2);
    expect(input.liabilities).toHaveLength(1);
    expect(input.rrspBalance).toBe(250_000);
    expect(excludedAccounts.map((e) => e.id)).toEqual(['a3']);
  });

  it('runs the named scenario and returns the projection with its input', async () => {
    const result = await service().cashFlow('h1', 'u1', { scenarioId: 's2' });
    expect(result.scenario?.id).toBe('s2');
    expect(result.input.retirementAge).toBe(58);
    expect(result.years.length).toBeGreaterThan(10);
  });

  it('runs Monte Carlo with the scenario volatility and a bounded trial count', async () => {
    const result = await service().monteCarlo('h1', 'u1', { scenarioId: 's1', trials: 5, seed: 7 });
    expect(result.trials).toBe(100);
    expect(result.percentilesByYear.length).toBeGreaterThan(10);
    expect(result.excludedAccounts).toHaveLength(1);
  });

  it('asks what happens if one adult dies early, in every household run', async () => {
    const survivorCase = { memberId: 'm2', lastAge: 65 };
    const both = await service().cashFlow('h1', 'u1');
    const alone = await service().cashFlow('h1', 'u1', { survivorCase });
    expect(alone.input.survivorCase).toEqual(survivorCase);
    expect(alone.years.at(-1)!.expenses).toBeLessThan(both.years.at(-1)!.expenses);
    const trials = await service().monteCarlo('h1', 'u1', { survivorCase, trials: 100, seed: 7 });
    const plain = await service().monteCarlo('h1', 'u1', { trials: 100, seed: 7 });
    expect(trials.percentilesByYear.at(-1)).not.toEqual(plain.percentilesByYear.at(-1));
    for (const wrong of [{ memberId: 'gone', lastAge: 65 }, { memberId: 'm2' }, 'm2']) {
      await expect(service().cashFlow('h1', 'u1', { survivorCase: wrong })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('runs a scenario with changes of its own, the same as storing them, and stores nothing', async () => {
    const records = {
      ...household,
      members: household.members.map((m) => ({
        ...m,
        incomeSources: m.incomeSources.map((source) => ({ ...source, id: `pay-${m.id}`, endAge: null })),
      })),
      scenarios: [{ id: 's1', name: 'Base', parameters: JSON.stringify({
        retirementAge: 62, lifeExpectancy: 92, volatility: 0.1, memberRetirementAges: { m2: 61 },
        recordChanges: { 'pay-m2': { annualAmount: 70_000 } },
      }) }],
    };
    const changes = {
      retirementAge: 55, expectedReturnRate: 0.05, recordChanges: { 'pay-m1': { annualAmount: 90_000 }, 'pay-m2': { endAge: 57 } },
    };
    const asked = await service(records).cashFlow('h1', 'u1', { scenarioId: 's1', changes });
    expect(asked.changes).toEqual(changes);
    const stored = { ...records, scenarios: [{ id: 's1', name: 'Base', parameters: JSON.stringify({
      retirementAge: 55, lifeExpectancy: 92, volatility: 0.1, expectedReturnRate: 0.05, memberRetirementAges: { m2: 61 },
      recordChanges: { 'pay-m1': { annualAmount: 90_000 }, 'pay-m2': { annualAmount: 70_000, endAge: 57 } },
    }) }] };
    const saved = await service(stored).cashFlow('h1', 'u1', { scenarioId: 's1' });
    expect(saved.changes).toBeNull();
    expect(asked.input).toEqual(saved.input);
    expect(asked.years).toEqual(saved.years);
    // Nothing the changes leave out is filled in: only the unchanged scenario's own gaps are defaults.
    expect(asked.defaultsUsed.sort()).toEqual(['cppStartAge', 'inflationRate', 'oasStartAge']);

    const trials = { scenarioId: 's1', trials: 100, seed: 7 };
    expect(await service(records).monteCarlo('h1', 'u1', { ...trials, changes }))
      .toEqual(await service(stored).monteCarlo('h1', 'u1', trials));
  });

  it('refuses changes it cannot read or that name nothing in the plan', async () => {
    for (const changes of [
      'early', { retirementAge: 20 }, { retirmentAge: 55 }, { recordChanges: { gone: { annualAmount: 1 } } },
      { memberRetirementAges: { gone: 55 } },
    ]) {
      await expect(service().cashFlow('h1', 'u1', { changes })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('scores readiness on the stored plan, the same each time for one seed', async () => {
    const first = await service().readinessScore('h1', 'u1', { scenarioId: 's2', seed: 7 });
    expect(first.scenario?.id).toBe('s2');
    expect(first.score).toBeGreaterThan(0);
    expect(await service().readinessScore('h1', 'u1', { scenarioId: 's2', seed: 7 })).toEqual(first);
  });

  it('says whose ages the plan counts in and which assumptions were filled in', async () => {
    const { primaryMemberId, defaultsUsed } = await service().cashFlow('h1', 'u1', { scenarioId: 's1' });
    expect(primaryMemberId).toBe('m1');
    expect([...defaultsUsed].sort()).toEqual(['cppStartAge', 'expectedReturnRate', 'inflationRate', 'oasStartAge']);
  });

  it('ranks next moves on the stored plan and measures the rest on top of accepted ones', async () => {
    const withRoom = {
      ...household,
      members: household.members.map((m) => ({ ...m, tfsaContributionRoom: m.id === 'm1' ? 20_000 : null })),
      accounts: [...household.accounts, { id: 'a4', name: 'Broker', type: 'NON_REG', balance: 100_000, taxAttributionHistory: [] }],
    };
    const first = await service(withRoom).nextMoves('h1', 'u1', { scenarioId: 's1' });
    expect(first.scenario?.id).toBe('s1');
    expect(first.moves.length).toBeGreaterThan(0);
    expect(first.moves.some((m) => m.id === 'tfsa:household:room')).toBe(true);
    const next = await service(withRoom).nextMoves('h1', 'u1', { scenarioId: 's1', accepted: [first.moves[0].id] });
    expect(next.accepted.map((a) => a.id)).toEqual([first.moves[0].id]);
    expect(next.current).toEqual(first.moves[0].outcome);
  });

  it('answers 400 for accepted moves it cannot read or that no longer fit', async () => {
    for (const accepted of ['cpp:m1:70', [1], ['cpp:gone:70'], Array(51).fill('cpp:m1:70')]) {
      await expect(service().nextMoves('h1', 'u1', { accepted })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('finds the most the stored plan can spend, and less when money is left behind', async () => {
    const all = await service().maxSpending('h1', 'u1', { scenarioId: 's1' });
    expect(all.fromAge).toBe(62);
    expect(all.answers.map((a) => a.shape)).toEqual(['level', 'more-early']);
    const some = await service().maxSpending('h1', 'u1', { scenarioId: 's1', leaveBehind: 100_000 });
    expect(some.answers[0].perYear).toBeLessThan(all.answers[0].perYear);
    for (const leaveBehind of [-1, 'lots', Infinity]) {
      await expect(service().maxSpending('h1', 'u1', { leaveBehind })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('finds the level income that lasts, for the scenario and changes asked about', async () => {
    const plain = await service().levelIncome('h1', 'u1', { scenarioId: 's1', trials: 100 });
    expect(plain).toMatchObject({ scenario: { id: 's1' }, primaryMemberId: 'm1', fromAge: 62, chance: 0.95, trials: 100, withdrawalStrategy: 'oas-optimized' });
    expect(plain.perYear).toBeGreaterThan(0);
    const changes = { withdrawalStrategy: 'rrsp-then-tfsa' };
    expect(await service().levelIncome('h1', 'u1', { scenarioId: 's1', trials: 100, changes })).toMatchObject({ changes, ...changes });
    // Living on it is a run like any other, and lasts as often as it says.
    const run = await service().monteCarlo('h1', 'u1', { scenarioId: 's1', trials: 100, seed: 42, changes: { retirementIncome: plain.perYear } });
    expect(run.successRate).toBeGreaterThanOrEqual(0.95);
    for (const chance of [0, 1, '0.9']) {
      await expect(service().levelIncome('h1', 'u1', { chance })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('tries ways of paying down a loan that bought an account, and refuses ones that fit no debt', async () => {
    const account = { id: 'margin', name: 'Margin', type: 'NON_REG', balance: 300_000, costBasis: 200_000, annualInvestmentIncome: 6_000, taxAttributionHistory: [] };
    const loan = { id: 'loan', name: 'Loan', balance: 150_000, interestRate: 0.05, interestDeductible: true, investmentAccountId: 'margin' };
    const found = { ...household, accounts: [...household.accounts, account], liabilities: [{ id: 'mortgage', ...household.liabilities[0] }, loan] };
    const changes = { loanPlans: { loan: { payouts: 'repay-loan', sell: 'last' } } };
    const stored = await service(found).cashFlow('h1', 'u1');
    const tried = await service(found).cashFlow('h1', 'u1', { changes });
    expect(tried.years[1].investmentLoanBalance).toBeLessThan(stored.years[1].investmentLoanBalance!);

    const ask = { changes, trials: 100 };
    const included = await service(found).levelIncome('h1', 'u1', ask);
    const onTop = await service(found).levelIncome('h1', 'u1', { ...ask, debtPayments: 'on-top' });
    expect(onTop.perYear!).toBeLessThan(included.perYear!);

    for (const loanPlans of [{ gone: { payoffAge: 60 } }, { mortgage: { sell: 'last' } }, { loan: { sell: 'never' } }]) {
      await expect(service(found).cashFlow('h1', 'u1', { changes: { loanPlans } })).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(service(found).levelIncome('h1', 'u1', { debtPayments: 'maybe' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers for a saved plan from memory when the same changes were just tried', async () => {
    const changes = { cppStartAge: 70, retirementAge: 60 };
    const found = { ...household, scenarios: [...household.scenarios] };
    const api = service(found);
    const run = vi.spyOn(ProjectionsService.prototype, 'runMonteCarlo');
    const tried = await api.monteCarlo('h1', 'u1', { scenarioId: 's1', trials: 100, changes });
    found.scenarios[0] = { ...found.scenarios[0], parameters: JSON.stringify({ ...JSON.parse(found.scenarios[0].parameters), ...changes }) };
    expect(await api.monteCarlo('h1', 'u1', { scenarioId: 's1', trials: 100 })).toEqual(tried);
    expect(run).toHaveBeenCalledOnce();
    await api.monteCarlo('h1', 'u1', { scenarioId: 's1', trials: 100, changes: { cppStartAge: 65 } });
    expect(run).toHaveBeenCalledTimes(2);
    run.mockRestore();
    await expect(api.monteCarlo('h1', 'someone else', { trials: 100 })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('tries spending rules, says how they play out, and refuses ones it cannot follow', async () => {
    const changes = { spendingRules: { badMarkets: { cut: 0.1, below: 0.75 }, later: { cut: 0.15, fromAge: 75 } } };
    const plain = await service().levelIncome('h1', 'u1', { scenarioId: 's1', trials: 100 });
    const tried = await service().levelIncome('h1', 'u1', { scenarioId: 's1', trials: 100, changes });
    expect(tried.perYear!).toBeGreaterThan(plain.perYear!);
    expect(tried.rules!.byAge[0]).toMatchObject({ age: 62, cutShare: 0 });
    for (const spendingRules of [{ badMarkets: { cut: 0.1 } }, { later: { cut: 2, fromAge: 75 } }, { sometimes: true }]) {
      await expect(service().levelIncome('h1', 'u1', { changes: { spendingRules } })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('counts ages on the member the household chose', async () => {
    const chosen = service({ ...household, primaryMemberId: 'm2' });
    const { primaryMemberId, input } = await chosen.cashFlow('h1', 'u1');
    expect(primaryMemberId).toBe('m2');
    expect(input.currentAge).toBe(input.members!.find((m) => m.id === 'm2')!.currentAge);
    expect(input.members!.find((m) => m.id === 'm1')!.retirementAge).toBe(62);
    // Someone since removed counts as no choice.
    expect((await service({ ...household, primaryMemberId: 'gone' }).cashFlow('h1', 'u1')).primaryMemberId).toBe('m1');
  });

  it('pays for the stored goals in priority order, and only for the household\'s own user', async () => {
    const result = await service().goals('h1', 'u1', 's1');
    expect(result.goals.map((g) => g.id)).toEqual(['g2', 'g1']);
    await expect(service().goals('h1', 'someone-else')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('compares retirement ages on the stored plan, and agrees with the plan at its own age', async () => {
    const result = await service().retirementAges('h1', 'u1', { scenarioId: 's1', minAge: 60, maxAge: 64 });
    expect(result).toMatchObject({ primaryMemberId: 'm1', plannedAge: 62 });
    expect(result.ages.map((a) => a.retirementAge)).toEqual([60, 61, 62, 63, 64]);
    const plan = await service().cashFlow('h1', 'u1', { scenarioId: 's1' });
    const last = plan.years.at(-1)!;
    const real = last.totalNetWorth / 1.02 ** (last.age - plan.years[0].age);
    expect(result.ages[2].finalNetWorth).toBeCloseTo(real, 0);
    expect(result.ages[2].firstShortfallAge).toBe(plan.years.find((y) => y.netCashFlow < -1)?.age ?? null);
    for (const wrong of [{ minAge: '60' }, { maxAge: 200 }, { minAge: 65, maxAge: 60 }, { endAge: 20 }]) {
      await expect(service().retirementAges('h1', 'u1', wrong)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('runs every simulation on the stored plan of the household\'s own user', async () => {
    const backtest = await service().backtest('h1', 'u1', 's1');
    expect(backtest.windows[0].balanceByYear[0].age).toBe(62);
    const guardrails = await service().guardrails('h1', 'u1', 's1');
    expect(guardrails.years[0].age).toBe(62);
    const history = await service().historicalScenarios('h1', 'u1', { scenarioId: 's1', trials: 100 });
    expect(history).toMatchObject({ trials: 100, scenario: { id: 's1' } });
    expect((await service().successWith('h1', 'u1', { spendingShare: 0.5 })).successRate)
      .toBeGreaterThanOrEqual((await service().successWith('h1', 'u1', { spendingShare: 1.5 })).successRate);
    await expect(service().successWith('h1', 'u1', { equityFraction: 2 })).rejects.toBeInstanceOf(BadRequestException);
    for (const run of [service().backtest('h1', 'other'), service().guardrails('h1', 'other'),
      service().successWith('h1', 'other'), service().historicalScenarios('h1', 'other'), service().retirementAges('h1', 'other')]) {
      await expect(run).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('refuses another user\'s household and an unknown scenario', async () => {
    await expect(service().build('h1', 'someone-else')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service().build('h1', 'u1', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
