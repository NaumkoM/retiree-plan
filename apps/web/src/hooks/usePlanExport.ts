import { useState, useMemo, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useApi } from './useApi';
import { inTodaysDollars } from '@retiree-plan/finance-engine';
import { shortfallAgeOf, type HouseholdPlanAnswer } from './useHouseholdPlan';
import type {
  RetirementPlanData,
  PdfProjectionRow,
  PdfScenarioParameters,
  PdfProjYear,
  PdfMcBand,
} from '../components/PdfReport';

type ScenarioProjResult = {
  rows: PdfProjectionRow[];
  allYears: PdfProjYear[];
  mcBands: PdfMcBand[];
  successRate: number | null;
  depleted: number | null;
  nwAtRetirement: number | null;
  expenseTotal: number;
};

/**
 * Builds a complete `RetirementPlanData` object ready to pass to `PdfDownloadButton`.
 * Fetches per-scenario cash-flow projections and Monte Carlo bands for PDF charts.
 *
 * Nothing runs until `wanted`: each scenario's 1,000 trials keep the server busy for
 * seconds, and other pages would wait for them. After that an edit runs it again.
 */
export function usePlanExport(wanted: boolean): {
  planData: RetirementPlanData | null;
  projectionsLoading: boolean;
} {
  const { apiFetch } = useApi();

  const { data: households } = useQuery<any[]>({
    queryKey: ['households'],
    queryFn: () => apiFetch('/households'),
  });

  const [scenarioProjections, setScenarioProjections] = useState<Record<string, ScenarioProjResult>>({});
  const [projectionsLoading, setProjectionsLoading] = useState(false);
  const householdId = households?.[0]?.id;
  // The plan depends on the expenses too, so an edit to them runs the report again.
  const { data: expenseItems, isPending: waitingForExpenses } = useQuery<any[]>({
    queryKey: ['expenses', householdId],
    queryFn: () => apiFetch(`/expenses/household/${householdId}`),
    enabled: !!householdId,
  });
  const householdExpenseTotal = expenseItems?.length
    ? expenseItems.reduce((s: number, e: any) => s + (e.annualAmount ?? 0), 0)
    : null;

  useEffect(() => {
    const hh = households?.[0];
    if (!wanted || !hh || !hh.scenarios?.length || waitingForExpenses) return;
    if (!hh.members?.length) return;
    let current = true;

    const fetchAllProjections = async () => {
      setProjectionsLoading(true);
      const results: Record<string, ScenarioProjResult> = {};

      for (const scenario of hh.scenarios) {
        try {
          const ask = <T,>(question: string, body: Record<string, unknown> = {}) =>
            apiFetch<T>(`/projections/household/${hh.id}/${question}`, {
              method: 'POST',
              body: JSON.stringify({ scenarioId: scenario.id, ...body }),
            });
          const plan = await ask<HouseholdPlanAnswer>('cash-flow');
          const years: any[] = inTodaysDollars(plan.years, plan.input.inflationRate);
          const rows: PdfProjectionRow[] = years
            .filter((_: any, i: number) => i % 5 === 0 || i === years.length - 1)
            .map((y: any) => ({
              year: y.age as number,
              totalIncome: (y.totalIncome as number) ?? 0,
              totalExpenses: (y.expenses ?? y.totalExpenses ?? 0) as number,
              tax: (y.totalTax ?? y.taxPaid ?? undefined) as number | undefined,
              netWorth: (y.totalNetWorth ?? y.netWorth ?? 0) as number,
            }));

          const depleted = shortfallAgeOf(plan.years);
          const nwAtRetirement = years.find((y: any) => y.age === plan.input.retirementAge)?.totalNetWorth ?? null;

          const allYears: PdfProjYear[] = years.map((y: any) => ({
            age: y.age as number,
            rrspBalance: (y.rrspBalance ?? 0) as number,
            tfsaBalance: (y.tfsaBalance ?? 0) as number,
            nonRegBalance: (y.nonRegBalance ?? 0) as number,
            cashBalance: (y.cashBalance ?? 0) as number,
            employmentIncome: (y.employmentIncome ?? 0) as number,
            cppIncome: (y.cppIncome ?? 0) as number,
            oasIncome: (y.oasIncome ?? 0) as number,
            rrspWithdrawal: (y.rrspWithdrawal ?? 0) as number,
            tfsaWithdrawal: (y.tfsaWithdrawal ?? 0) as number,
            nonRegWithdrawal: (y.nonRegWithdrawal ?? 0) as number,
            totalTax: (y.totalTax ?? y.taxPaid ?? 0) as number,
            netCashFlow: (y.netCashFlow ?? 0) as number,
          }));

          let mcBands: PdfMcBand[] = [];
          let successRate: number | null = null;
          try {
            const mcData: any = await ask('monte-carlo', { trials: 1000, seed: 42 });
            successRate = mcData.successRate ?? null;
            const allBands: any[] = inTodaysDollars(mcData.percentilesByYear ?? [], mcData.inflationRate);
            mcBands = allBands
              .filter((_: any, i: number) => i % 3 === 0 || i === allBands.length - 1)
              .map((b: any) => ({
                age: b.age as number,
                p5: b.p5 as number,
                p25: b.p25 as number,
                p50: b.p50 as number,
                p75: b.p75 as number,
                p95: b.p95 as number,
              }));
          } catch { /* Monte Carlo is optional; skip on error */ }

          results[scenario.id] = { rows, allYears, mcBands, successRate, depleted, nwAtRetirement, expenseTotal: plan.input.annualExpenses };
        } catch {
          // Skip on error — scenario will appear without projection data
        }
      }

      if (!current) return;
      setScenarioProjections(results);
      setProjectionsLoading(false);
    };

    void fetchAllProjections();
    return () => { current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, households, expenseItems, waitingForExpenses]);

  const planData = useMemo((): RetirementPlanData | null => {
    const hh = households?.[0];
    if (!hh) return null;
    return {
      householdName: hh.name ?? 'My Household',
      generatedAt: new Date().toLocaleDateString('en-CA'),
      members: (hh.members ?? []).map((m: any) => ({
        name: m.name,
        birthYear: m.dateOfBirth
          ? new Date(m.dateOfBirth).getFullYear()
          : new Date().getFullYear() - 50,
        retirementAge: m.retirementAge ?? 65,
        province: m.province,
        country: m.country,
      })),
      incomeSources: (hh.members ?? []).flatMap((m: any) =>
        (m.incomeSources ?? []).map((src: any) => ({
          name: src.name,
          type: src.type ?? 'Other',
          annualAmount: src.annualAmount ?? 0,
          startYear: src.startAge,
          endYear: src.endAge,
          memberName: m.name,
        }))
      ),
      accounts: (hh.accounts ?? []).map((acc: any) => ({
        name: acc.name,
        type: acc.type ?? 'Other',
        balance: acc.balance ?? 0,
      })),
      scenarios: (hh.scenarios ?? []).map((s: any) => {
        const proj = scenarioProjections[s.id];
        const p: Record<string, any> = (() => {
          try {
            return typeof s.parameters === 'string' ? JSON.parse(s.parameters) : (s.parameters ?? {});
          } catch { return {}; }
        })();
        const params: PdfScenarioParameters = {
          retirementAge: p.retirementAge,
          lifeExpectancy: p.lifeExpectancy,
          inflationRate: p.inflationRate,
          expectedReturnRate: p.expectedReturnRate,
          cppStartAge: p.cppStartAge,
          oasStartAge: p.oasStartAge,
          rrifConversionAge: p.rrifStartAge ?? p.rrifConversionAge,
          investSurplus: p.investSurplus,
          cashSavingsRate: p.cashSavingsRate,
          annualExpenses: proj?.expenseTotal ?? p.annualExpenses,
        };
        return {
          name: s.name,
          description: s.description,
          parameters: params,
          projectionRows: proj?.rows,
          allYears: proj?.allYears,
          mcBands: proj?.mcBands,
          successRate: proj?.successRate ?? undefined,
          portfolioDepletionAge: proj?.depleted ?? undefined,
          netWorthAtRetirement: proj?.nwAtRetirement ?? undefined,
        };
      }),
      annualExpenses: householdExpenseTotal ?? hh.annualExpenses ?? 0,
      notes: hh.notes,
    };
  }, [households, scenarioProjections, householdExpenseTotal]);

  return { planData, projectionsLoading };
}
