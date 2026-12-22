/** Projection fields that are not amounts of money. */
const NOT_MONEY = new Set(['year', 'age', 'appliedReturnRate', 'spendingFactor']);

function scaled<T extends object>(row: T, factor: number): T {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      if (typeof value === 'number' && !NOT_MONEY.has(key)) return [key, Math.round(value * factor * 100) / 100];
      if (Array.isArray(value)) {
        return [key, value.map((item) => (item && typeof item === 'object' ? scaled(item, factor) : item))];
      }
      return [key, value];
    }),
  ) as T;
}

/**
 * The same projection with every amount in today's dollars: each year is divided by the
 * inflation the projection built into it. Works for the yearly rows and for Monte Carlo's
 * percentiles by year; the first row is this year.
 */
export function inTodaysDollars<T extends { age: number }>(rows: readonly T[], inflationRate: number): T[] {
  const start = rows[0]?.age ?? 0;
  return rows.map((row) => scaled(row, 1 / Math.pow(1 + inflationRate, row.age - start)));
}
