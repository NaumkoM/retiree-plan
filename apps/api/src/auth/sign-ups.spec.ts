import * as bcrypt from 'bcrypt';
import { ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';

const PASSWORD = 'Password123!';

async function serviceWith(emails: string[]) {
  const password = await bcrypt.hash(PASSWORD, 4);
  const users = emails.map((email, i) => ({ id: `u${i}`, email, password, name: null, mfaEnabled: false }));
  const prisma = {
    user: {
      findFirst: vi.fn(async () => users[0] ?? null),
      findUnique: vi.fn(async ({ where }: any) => users.find((user) => user.email === where.email) ?? null),
      create: vi.fn(async ({ data }: any) => {
        const user = { id: `u${users.length}`, mfaEnabled: false, ...data };
        users.push(user);
        return user;
      }),
    },
  };
  return { prisma, service: new AuthService(prisma as any, new JwtService({ secret: 'test-only' })) };
}

describe('creating an account', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is open for the first person, then closes', async () => {
    const { service } = await serviceWith([]);
    expect(await service.signUpsOpen()).toBe(true);
    expect(await service.register('first@example.com', PASSWORD)).toHaveProperty('accessToken');
    expect(await service.signUpsOpen()).toBe(false);
    await expect(service.register('second@example.com', PASSWORD)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not say whether an email already has an account', async () => {
    const { service, prisma } = await serviceWith(['first@example.com']);
    await expect(service.register('first@example.com', PASSWORD)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('leaves everyone who has an account able to sign in', async () => {
    const { service } = await serviceWith(['first@example.com', 'second@example.com']);
    for (const email of ['first@example.com', 'second@example.com']) {
      expect(await service.login(email, PASSWORD)).toHaveProperty('accessToken');
    }
  });

  it('can be opened by the person running the server, and only by "true"', async () => {
    const { service } = await serviceWith(['first@example.com']);
    vi.stubEnv('ALLOW_SIGN_UPS', 'false');
    expect(await service.signUpsOpen()).toBe(false);
    vi.stubEnv('ALLOW_SIGN_UPS', 'true');
    expect(await service.register('second@example.com', PASSWORD)).toHaveProperty('accessToken');
  });
});
