import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OwnershipService } from './ownership.service';
import { HouseholdOwnershipGuard } from './ownership.guard';
import { OWNS_KEY, OwnedRef } from './owns.decorator';
import { PrismaService } from '../prisma/prisma.service';

// Two users, one household each. Every record below belongs to household h1 (user u1)
// unless its id ends in 2.
const households: Record<string, string> = { h1: 'u1', h2: 'u2' };
const byId = (id: string) => (id.endsWith('2') ? 'h2' : 'h1');
const rowFor = (id: string) => (id.startsWith('missing') ? null : { householdId: byId(id) });

const fakePrisma = {
  household: {
    findFirst: async ({ where }: any) => (households[where.id] === where.userId ? { id: where.id } : null),
  },
  householdMember: { findUnique: async ({ where }: any) => rowFor(where.id) },
  incomeSource: {
    findUnique: async ({ where }: any) => {
      const row = rowFor(where.id);
      return row ? { member: row } : null;
    },
  },
  account: { findUnique: async ({ where }: any) => rowFor(where.id) },
  expense: { findUnique: async ({ where }: any) => rowFor(where.id) },
  scenario: { findUnique: async ({ where }: any) => rowFor(where.id) },
  goal: { findUnique: async ({ where }: any) => rowFor(where.id) },
  milestoneEvent: { findUnique: async ({ where }: any) => rowFor(where.id) },
  realEstate: { findUnique: async ({ where }: any) => rowFor(where.id) },
  decisionRecord: { findUnique: async ({ where }: any) => rowFor(where.id) },
} as unknown as PrismaService;

const service = new OwnershipService(fakePrisma);

function contextFor(refs: OwnedRef[], req: any) {
  const handler = () => undefined;
  Reflect.defineMetadata(OWNS_KEY, refs, handler);
  return {
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => req }),
  } as any;
}

const guard = new HouseholdOwnershipGuard(new Reflector(), service);

describe('OwnershipService', () => {
  it('accepts a record in the user’s own household', async () => {
    await expect(service.assertOwns('u1', 'account', 'acc1')).resolves.toBeUndefined();
    await expect(service.assertOwns('u1', 'income', 'inc1')).resolves.toBeUndefined();
    await expect(service.assertOwns('u1', 'household', 'h1')).resolves.toBeUndefined();
  });

  it('answers 404 for another user’s record, the same as a missing one', async () => {
    await expect(service.assertOwns('u1', 'account', 'acc2')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.assertOwns('u1', 'household', 'h2')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.assertOwns('u1', 'scenario', 'missing-1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('HouseholdOwnershipGuard', () => {
  const user = { id: 'u1' };

  it('lets a route without @Owns through', async () => {
    await expect(guard.canActivate(contextFor([], { user }))).resolves.toBe(true);
  });

  it('checks params, query and nested body keys', async () => {
    const refs: OwnedRef[] = [
      { in: 'param', key: 'id', kind: 'decisionRecord' },
      { in: 'body', key: 'replacement.householdId', kind: 'household', optional: true },
    ];
    await expect(
      guard.canActivate(contextFor(refs, { user, params: { id: 'dr1' }, body: { replacement: { householdId: 'h1' } } })),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(contextFor(refs, { user, params: { id: 'dr1' }, body: { replacement: { householdId: 'h2' } } })),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(guard.canActivate(contextFor(refs, { user, params: { id: 'dr1' }, body: {} }))).resolves.toBe(true);
  });

  it('refuses a create aimed at another user’s household', async () => {
    const refs: OwnedRef[] = [{ in: 'body', key: 'householdId', kind: 'household' }];
    await expect(guard.canActivate(contextFor(refs, { user, body: { householdId: 'h2' } }))).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('needs a required id and a signed-in user', async () => {
    const refs: OwnedRef[] = [{ in: 'param', key: 'id', kind: 'account' }];
    await expect(guard.canActivate(contextFor(refs, { user, params: {} }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(guard.canActivate(contextFor(refs, { params: { id: 'acc1' } }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
