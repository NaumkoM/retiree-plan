/**
 * The accounts form saves non-registered accounts as 'NON_REG', while the shared
 * schema, the OFX/CSV importers and the API use 'NON_REGISTERED'. Projections must
 * count both, or imported non-registered savings silently drop out of the plan.
 */
export function isNonRegistered(type: string | null | undefined): boolean {
  return type === 'NON_REG' || type === 'NON_REGISTERED';
}

/** Total yearly contribution across every account of one type (not just the first). */
export function totalContribution(
  accounts: ReadonlyArray<{ type: string; annualContribution?: number | null }> | null | undefined,
  type: string,
): number {
  return (accounts ?? [])
    .filter((a) => a.type === type)
    .reduce((sum, a) => sum + (a.annualContribution ?? 0), 0);
}
