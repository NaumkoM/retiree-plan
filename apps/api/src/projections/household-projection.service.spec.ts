import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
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

function service(found: any = household) {
  const prisma = {
    household: { findFirst: vi.fn(async ({ where }: any) => (where.userId === 'u1' ? found : null)) },
    expense: { findMany: vi.fn(async () => expenses) },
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
    const result = await service().cashFlow('h1', 'u1', 's2');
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

  it('refuses another user\'s household and an unknown scenario', async () => {
    await expect(service().build('h1', 'someone-else')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service().build('h1', 'u1', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
