import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { firstShortfallYearIndex, inTodaysDollars, type CashFlowInput } from '@retiree-plan/finance-engine';
import type { ProjectionYear } from '@retiree-plan/shared';
import { useApi } from './useApi';

export interface HouseholdPlanAnswer {
  scenario: { id: string; name: string } | null;
  primaryMemberId: string;
  input: CashFlowInput;
  /** In future dollars, as the engine runs them. */
  years: ProjectionYear[];
}

/** First age the plan can't pay for, or null. Debts alone never count as running short. */
export function shortfallAgeOf(years: ProjectionYear[]): number | null {
  const index = firstShortfallYearIndex(years);
  return index === -1 ? null : years[index].age;
}

/**
 * The household's own plan, as the server runs it from everything stored (first scenario).
 * Asked again whenever a page opens, since an edit anywhere can change it.
 */
export function useHouseholdPlan(householdId: string | undefined, enabled = true) {
  const { apiFetch } = useApi();
  const query = useQuery<HouseholdPlanAnswer>({
    queryKey: ['household-plan', householdId],
    queryFn: () => apiFetch(`/projections/household/${householdId}/cash-flow`, { method: 'POST', body: '{}' }),
    enabled: enabled && !!householdId,
    staleTime: 0,
    retry: false,
  });
  const plan = query.data;
  /** The same years in today's dollars, which is what the pages show. */
  const realYears = useMemo(() => (plan ? inTodaysDollars(plan.years, plan.input.inflationRate) : undefined), [plan]);
  return { ...query, plan, realYears };
}
