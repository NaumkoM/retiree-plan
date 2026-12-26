import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { HouseholdAccess } from '../access/household-access';
import { LiabilitiesService } from './liabilities.service';
import { PrismaService } from '../prisma/prisma.service';

const OWNER = 'user-1';
const OTHER = 'user-2';

function makePrisma() {
  const households = [{ id: 'hh-1', userId: OWNER }];
  const members = [{ id: 'm-1', householdId: 'hh-1' }, { id: 'm-x', householdId: 'hh-2' }];
  const liabilities: any[] = [{ id: 'l-1', householdId: 'hh-1', name: 'Mortgage', balance: 100 }];
  return {
    household: {
      findFirst: vi.fn(async ({ where }: any) =>
        households.find((h) => h.id === where.id && h.userId === where.userId) ?? null),
    },
    householdMember: {
      findFirst: vi.fn(async ({ where }: any) =>
        members.find((m) => m.id === where.id && m.householdId === where.household.id) ?? null),
    },
    account: {
      findFirst: vi.fn(async ({ where }: any) =>
        [{ id: 'margin', type: 'NON_REG' }, { id: 'rrsp', type: 'RRSP' }].find((a) => a.id === where.id && where.householdId === 'hh-1') ?? null),
    },
    liability: {
      findMany: vi.fn(async ({ where }: any) => liabilities.filter((l) => l.householdId === where.householdId)),
      findFirst: vi.fn(async ({ where }: any) => {
        const l = liabilities.find((x) => x.id === where.id);
        if (!l) return null;
        const h = households.find((x) => x.id === l.householdId);
        return h && h.userId === where.household.userId ? l : null;
      }),
      create: vi.fn(async ({ data }: any) => ({ id: 'new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      delete: vi.fn(async ({ where }: any) => ({ id: where.id })),
    },
  };
}

describe('LiabilitiesService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let svc: LiabilitiesService;

  beforeEach(() => {
    prisma = makePrisma();
    svc = new LiabilitiesService(prisma as unknown as PrismaService, new HouseholdAccess(prisma as unknown as PrismaService));
  });

  it('lists debts for the owner', async () => {
    await expect(svc.findByHousehold('hh-1', OWNER)).resolves.toHaveLength(1);
  });

  it('does not list another user\'s debts', async () => {
    await expect(svc.findByHousehold('hh-1', OTHER)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.liability.findMany).not.toHaveBeenCalled();
  });

  it('creates a debt with checked fields', async () => {
    const created = await svc.create(
      { householdId: 'hh-1', name: ' Mortgage ', balance: 300000, interestRate: 0.05, liabilityType: 'mortgage', annualPayment: 24000 } as any,
      OWNER,
    );
    expect(created).toMatchObject({ name: 'Mortgage', liabilityType: 'MORTGAGE', balance: 300000, householdId: 'hh-1' });
  });

  it('will not create a debt in another user\'s household', async () => {
    await expect(svc.create({ householdId: 'hh-1', name: 'x', balance: 1 }, OTHER)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.liability.create).not.toHaveBeenCalled();
  });

  it('drops fields it does not know', async () => {
    await svc.create({ householdId: 'hh-1', name: 'Loan', balance: 1, id: 'forced', createdAt: 'x' } as any, OWNER);
    const data = prisma.liability.create.mock.calls[0][0].data;
    expect(data.id).toBeUndefined();
    expect(data.createdAt).toBeUndefined();
  });

  it('links a debt only to a non-registered account of the household', async () => {
    await expect(svc.update('l-1', { investmentAccountId: 'margin' }, OWNER)).resolves.toMatchObject({ investmentAccountId: 'margin' });
    await expect(svc.update('l-1', { investmentAccountId: null }, OWNER)).resolves.toMatchObject({ investmentAccountId: null });
    for (const wrong of ['rrsp', 'someone-elses']) {
      await expect(svc.update('l-1', { investmentAccountId: wrong }, OWNER)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('rejects bad values', async () => {
    await expect(svc.create({ householdId: 'hh-1', name: 'x', balance: -5 }, OWNER)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create({ householdId: 'hh-1', name: 'x', balance: 1, interestRate: 5 }, OWNER)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create({ householdId: 'hh-1', name: 'x', balance: 1, liabilityType: 'BOAT' }, OWNER)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create({ householdId: 'hh-1', name: 'x', balance: 1, payoffAge: 64.5 }, OWNER)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('only lets a member of the same household claim the interest', async () => {
    await expect(svc.create({ householdId: 'hh-1', name: 'x', balance: 1, memberId: 'm-x' }, OWNER)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create({ householdId: 'hh-1', name: 'x', balance: 1, memberId: 'm-1' }, OWNER)).resolves.toMatchObject({ memberId: 'm-1' });
  });

  it('updates and deletes only the owner\'s debts', async () => {
    await expect(svc.update('l-1', { balance: 50 }, OTHER)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.remove('l-1', OTHER)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.liability.update).not.toHaveBeenCalled();
    expect(prisma.liability.delete).not.toHaveBeenCalled();
    await expect(svc.update('l-1', { balance: 50, annualPayment: null }, OWNER)).resolves.toMatchObject({ balance: 50, annualPayment: null });
    await expect(svc.remove('l-1', OWNER)).resolves.toMatchObject({ id: 'l-1' });
  });
});
