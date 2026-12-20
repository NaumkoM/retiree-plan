/**
 * The one place that knows how each account type feeds a projection.
 *
 * The projection engine holds four pools of savings: RRSP-like (fully taxable on withdrawal),
 * TFSA, non-registered and cash. Every account type maps to one of those pools, or is left out
 * with a reason that the projection reports. Before this module, each page kept its own
 * `type === 'RRSP' || type === 'RRIF'` lists, and LIRA, LIF, RESP, pension and corporate
 * balances silently dropped out of every plan.
 */

/** The four savings pools the projection engine models. */
export type EngineBucket = 'rrsp' | 'tfsa' | 'nonReg' | 'cash';

export const ENGINE_BUCKETS: readonly EngineBucket[] = ['rrsp', 'tfsa', 'nonReg', 'cash'];

interface AccountTypeRule {
  /** Pool this type feeds, or null when the projection leaves it out. */
  bucket: EngineBucket | null;
  /** Why a type is left out, or how it is approximated; shown to the user. */
  note?: string;
}

/**
 * Every account type the app stores, including spellings older screens saved.
 * The accounts form saves `NON_REG` and `PENSION`; the shared schema and importers use
 * `NON_REGISTERED`. Both spellings stay valid so existing data keeps working.
 */
export const ACCOUNT_TYPE_RULES = {
  RRSP: { bucket: 'rrsp' },
  RRIF: { bucket: 'rrsp' },
  LIRA: {
    bucket: 'rrsp',
    note: 'Counted with RRSP savings: withdrawals are fully taxable. Locked-in withdrawal limits are not modelled.',
  },
  LIF: {
    bucket: 'rrsp',
    note: 'Counted with RRSP savings: withdrawals are fully taxable. The LIF maximum withdrawal is not modelled.',
  },
  PENSION: {
    bucket: 'rrsp',
    note: 'Counted with RRSP savings, as a defined contribution or commuted value. Enter a defined benefit pension as an income source instead.',
  },
  TFSA: { bucket: 'tfsa' },
  NON_REGISTERED: { bucket: 'nonReg' },
  NON_REG: { bucket: 'nonReg' },
  CASH: { bucket: 'cash' },
  RESP: {
    bucket: null,
    note: 'Left out: RESP savings are for a child’s education, not retirement spending.',
  },
  CORPORATE: {
    bucket: null,
    note: 'Left out: withdrawals from a corporation are taxed as dividends or salary, which the projection does not model.',
  },
} as const satisfies Record<string, AccountTypeRule>;

export type KnownAccountType = keyof typeof ACCOUNT_TYPE_RULES;

/** Every account type the API accepts, including legacy spellings. */
export const KNOWN_ACCOUNT_TYPES = Object.keys(ACCOUNT_TYPE_RULES) as KnownAccountType[];

export function isKnownAccountType(type: unknown): type is KnownAccountType {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(ACCOUNT_TYPE_RULES, type);
}

/** The pool an account type feeds, or null when the projection leaves it out. */
export function engineBucketOf(type: string | null | undefined): EngineBucket | null {
  return isKnownAccountType(type) ? ACCOUNT_TYPE_RULES[type].bucket : null;
}

/** True for both spellings of a non-registered account. */
export function isNonRegisteredType(type: string | null | undefined): boolean {
  return engineBucketOf(type) === 'nonReg';
}

/** The fields of an account that projections read. */
export interface BucketableAccount {
  id?: string;
  name?: string | null;
  type: string;
  balance?: number | null;
  annualContribution?: number | null;
  estimatedReturnRate?: number | null;
}

export interface ExcludedAccount {
  id?: string;
  name?: string | null;
  type: string;
  balance: number;
  reason: string;
}

export interface AccountBuckets<A extends BucketableAccount = BucketableAccount> {
  /** Accounts in each pool. */
  accounts: Record<EngineBucket, A[]>;
  /** Total balance in each pool. */
  balances: Record<EngineBucket, number>;
  /** Total yearly contribution into each pool, across every account (not just the first). */
  contributions: Record<EngineBucket, number>;
  /** Balance-weighted expected return per pool, where any account in it has one. */
  returnRates: Partial<Record<EngineBucket, number>>;
  /** Accounts the projection leaves out, with the reason to show the user. */
  excluded: ExcludedAccount[];
}

function emptyRecord<T>(make: () => T): Record<EngineBucket, T> {
  return { rrsp: make(), tfsa: make(), nonReg: make(), cash: make() };
}

/** Balance-weighted return of the accounts that state one; the first rate when all are empty. */
export function weightedReturnRate(accounts: readonly BucketableAccount[]): number | undefined {
  const rated = accounts.filter((a) => a.estimatedReturnRate != null);
  if (!rated.length) return undefined;
  const total = rated.reduce((sum, a) => sum + (a.balance ?? 0), 0);
  if (total <= 0) return rated[0].estimatedReturnRate as number;
  return rated.reduce((sum, a) => sum + (a.balance ?? 0) * (a.estimatedReturnRate as number), 0) / total;
}

/** Sort a household's accounts into the engine's pools, keeping what is left out and why. */
export function bucketAccounts<A extends BucketableAccount>(
  accounts: readonly A[] | null | undefined,
): AccountBuckets<A> {
  const grouped = emptyRecord<A[]>(() => []);
  const excluded: ExcludedAccount[] = [];
  for (const account of accounts ?? []) {
    const bucket = engineBucketOf(account.type);
    if (bucket) {
      grouped[bucket].push(account);
      continue;
    }
    const balance = account.balance ?? 0;
    if (balance === 0) continue;
    excluded.push({
      id: account.id,
      name: account.name,
      type: account.type,
      balance,
      reason: isKnownAccountType(account.type)
        ? (ACCOUNT_TYPE_RULES[account.type] as AccountTypeRule).note ?? 'Left out of the projection.'
        : `Left out: "${account.type}" is not an account type the projection knows.`,
    });
  }
  const balances = emptyRecord(() => 0);
  const contributions = emptyRecord(() => 0);
  const returnRates: Partial<Record<EngineBucket, number>> = {};
  for (const bucket of ENGINE_BUCKETS) {
    balances[bucket] = grouped[bucket].reduce((sum, a) => sum + (a.balance ?? 0), 0);
    contributions[bucket] = grouped[bucket].reduce((sum, a) => sum + (a.annualContribution ?? 0), 0);
    const rate = weightedReturnRate(grouped[bucket]);
    if (rate != null) returnRates[bucket] = rate;
  }
  return { accounts: grouped, balances, contributions, returnRates, excluded };
}
