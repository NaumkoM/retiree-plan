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

function service(found: any = household) {
  const prisma = {
    household: { findFirst: vi.fn(async ({ where }: any) => (where.userId === 'u1' ? found : null)) },
    expense: { findMany: vi.fn(async () => expenses) },
    goal: { findMany: vi.fn(async () => goals) },
  } as any;
  return new HouseholdProjectionService(prisma, new ProjectionsService(prisma, {} as any));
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

  it('pays for the stored goals in priority order, and only for the household\'s own user', async () => {
    const result = await service().goals('h1', 'u1', 's1');
    expect(result.goals.map((g) => g.id)).toEqual(['g2', 'g1']);
    await expect(service().goals('h1', 'someone-else')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses another user\'s household and an unknown scenario', async () => {
    await expect(service().build('h1', 'someone-else')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service().build('h1', 'u1', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
