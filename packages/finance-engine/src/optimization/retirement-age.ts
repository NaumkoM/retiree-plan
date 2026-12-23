/**
 * The same plan with one person retiring at another age, and what each age would come to.
 */
import type { ProjectionYear } from '@retiree-plan/shared';
import { firstShortfallYearIndex, runCashFlowProjection, type CashFlowInput } from '../projection/cash-flow.js';
import { inTodaysDollars } from '../projection/todays-dollars.js';

/** Whether an income is pay from work, which stops at retirement. */
export const isWork = (type: string | undefined) => {
  const name = (type ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return name === '' || name === 'EMPLOYMENT' || name === 'SELF_EMPLOYMENT';
};

/**
 * One member retiring at `until`. Pay with an end age at retirement moves with it, and pay
 * recorded to run past an earlier retirement stops there. A pension that starts at retirement
 * waits for a later one, but never starts sooner than recorded for an earlier one.
 */
export function withRetirementAge(input: CashFlowInput, memberId: string | undefined, until: number): CashFlowInput {
  const member = input.members?.find((m) => m.id === memberId);
  const from = member?.retirementAge ?? input.retirementAge;
  return {
    ...input,
    // The member with no retirement age of their own is the one the plan's age belongs to.
    ...(member?.retirementAge != null
      ? { members: input.members?.map((m) => (m.id === memberId ? { ...m, retirementAge: until } : m)) }
      : { retirementAge: until }),
    memberIncomeSources: input.memberIncomeSources?.map((src) => {
      if (src.memberId !== memberId) return src;
      if (!isWork(src.type)) return src.startAge === from && until > from ? { ...src, startAge: until } : src;
      if (src.endAge == null) return src;
      if (src.endAge === from || src.endAge === from - 1) return { ...src, endAge: src.endAge + (until - from) };
      return until < from ? { ...src, endAge: Math.min(src.endAge, until - 1) } : src;
    }),
  };
}

/** What a plan comes to when the person it is built around retires at one age. */
export interface RetirementAgeResult {
  retirementAge: number;
  /** Savings less debts at the end of the plan, in today's dollars. Property still owned is left out. */
  finalNetWorth: number;
  /** First age at which the plan can't pay for the year, or null when it always can. */
  firstShortfallAge: number | null;
  /** The projection in today's dollars, without the per-person detail. */
  years: ProjectionYear[];
}

/** Runs the plan once for each retirement age of one member. */
export function compareRetirementAges(
  plan: CashFlowInput,
  memberId: string | undefined,
  ages: readonly number[],
): RetirementAgeResult[] {
  return ages.map((retirementAge) => {
    const input = withRetirementAge(plan, memberId, retirementAge);
    const projection = runCashFlowProjection(input);
    const short = firstShortfallYearIndex(projection);
    const years = inTodaysDollars(projection.map(({ memberBreakdown: _, ...year }) => year), plan.inflationRate);
    return {
      retirementAge,
      finalNetWorth: years.at(-1)?.totalNetWorth ?? 0,
      firstShortfallAge: short === -1 ? null : projection[short].age,
      years,
    };
  });
}
