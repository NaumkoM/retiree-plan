import { isNonRegisteredType } from '@retiree-plan/shared';

/**
 * The accounts form saves non-registered accounts as 'NON_REG', while the shared
 * schema, the OFX/CSV importers and the API use 'NON_REGISTERED'. Both count.
 * Pools for every type live in @retiree-plan/shared (accounts/engine-buckets).
 */
export const isNonRegistered = isNonRegisteredType;

/** Total yearly contribution across every account of one type (not just the first). */
export function totalContribution(
  accounts: ReadonlyArray<{ type: string; annualContribution?: number | null }> | null | undefined,
  type: string,
): number {
  return (accounts ?? [])
    .filter((a) => a.type === type)
    .reduce((sum, a) => sum + (a.annualContribution ?? 0), 0);
}
