import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OwnershipService } from './ownership.service';
import { OWNS_KEY, OwnedRef } from './owns.decorator';

function readPath(source: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>(
    (value, part) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined),
    source,
  );
}

/**
 * Checks every @Owns reference on the route against the signed-in user.
 * Controller-level guards run first, so the JWT guard has already set req.user.
 */
@Injectable()
export class HouseholdOwnershipGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private ownership: OwnershipService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const refs = this.reflector.get<OwnedRef[] | undefined>(OWNS_KEY, context.getHandler()) ?? [];
    if (refs.length === 0) return true;

    const req = context.switchToHttp().getRequest();
    const userId: string | undefined = req.user?.id;
    if (!userId) throw new UnauthorizedException();

    for (const ref of refs) {
      const source = ref.in === 'param' ? req.params : ref.in === 'query' ? req.query : req.body;
      const value = readPath(source, ref.key);
      if (value === undefined || value === null || value === '') {
        if (ref.optional) continue;
        throw new BadRequestException(`${ref.key} is required`);
      }
      if (typeof value !== 'string') throw new BadRequestException(`${ref.key} must be a string`);
      await this.ownership.assertOwns(userId, ref.kind, value);
    }
    return true;
  }
}
