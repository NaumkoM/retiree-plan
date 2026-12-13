import { SetMetadata } from '@nestjs/common';
import type { OwnedKind } from './ownership.service';

export const OWNS_KEY = 'retireeplan:owns';

/** Where in the request a record id is found, and what kind of record it names. */
export interface OwnedRef {
  in: 'param' | 'query' | 'body';
  /** Key in that part of the request; dots reach into nested objects ("replacement.householdId"). */
  key: string;
  kind: OwnedKind;
  /** When true, a missing value is allowed (the route checks nothing for it). Default false: missing is 400. */
  optional?: boolean;
}

/**
 * Requires the signed-in user to own the household behind each named id.
 * Use with HouseholdOwnershipGuard, after the JWT guard.
 *
 *   @Get(':id')
 *   @Owns({ in: 'param', key: 'id', kind: 'account' })
 */
export const Owns = (...refs: OwnedRef[]) => SetMetadata(OWNS_KEY, refs);
