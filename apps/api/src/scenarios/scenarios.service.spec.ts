import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { HouseholdAccess } from '../access/household-access';
import { ScenariosService } from './scenarios.service';

const stored = { id: 's1', name: 'Base', parameters: '{"retirementAge":65,"annualSavings":1000,"province":"ON"}' };
const prisma = {
  household: { findFirst: async () => ({ id: 'h1' }) },
  scenario: {
    findFirst: async () => ({ id: 's1', householdId: 'h1' }),
    findUniqueOrThrow: async () => stored,
    create: async ({ data }: any) => data,
    update: async ({ data }: any) => data,
  },
} as any;
const service = () => new ScenariosService(prisma, new HouseholdAccess(prisma));

describe('saving a scenario', () => {
  it('refuses an assumption the projection would not read, and says which', async () => {
    const create = service().create({ name: 'New', householdId: 'h1', parameters: { retirementAgee: 60 } }, 'u1');
    await expect(create).rejects.toBeInstanceOf(BadRequestException);
    await expect(create).rejects.toThrow(/retirementAgee/);
    await expect(service().update('s1', { parameters: { oasStartAge: 60 } }, 'u1')).rejects.toThrow(/oasStartAge/);
  });

  it('saves an old scenario without what nothing reads', async () => {
    const parameters = { ...JSON.parse(stored.parameters), retirementAge: 60, expectedReturn: 0.05 };
    const saved = await service().update('s1', { parameters }, 'u1');
    expect(JSON.parse(saved.parameters)).toEqual({ retirementAge: 60, expectedReturnRate: 0.05 });
  });

  it('leaves the assumptions alone when only the name changes', async () => {
    expect((await service().update('s1', { name: 'Renamed' }, 'u1')).parameters).toBeUndefined();
  });
});
