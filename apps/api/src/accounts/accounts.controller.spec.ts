import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { AccountsController } from './accounts.controller';

const user = { id: 'u1' };

function controller() {
  const service = { create: vi.fn(async (b) => b), update: vi.fn(async (_id, b) => b) };
  return { service, controller: new AccountsController(service as any) };
}

describe('AccountsController account types', () => {
  it('accepts every type the projection knows, including legacy spellings', async () => {
    const { controller: c, service } = controller();
    for (const type of ['RRSP', 'NON_REG', 'NON_REGISTERED', 'PENSION', 'LIRA', 'CORPORATE']) {
      await c.create({ name: type, type, balance: 1, householdId: 'h' }, user);
    }
    expect(service.create).toHaveBeenCalledTimes(6);
  });

  it('refuses an unknown type on create and update', () => {
    const { controller: c, service } = controller();
    expect(() => c.create({ name: 'x', type: 'SAVINGS', balance: 1, householdId: 'h' }, user)).toThrow(BadRequestException);
    expect(() => c.update('a', { type: 'rrsp' }, user)).toThrow(BadRequestException);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
  });

  it('lets an update leave the type alone', async () => {
    const { controller: c, service } = controller();
    await c.update('a', { balance: 5 }, user);
    expect(service.update).toHaveBeenCalledWith('a', { balance: 5 }, 'u1');
  });
});
