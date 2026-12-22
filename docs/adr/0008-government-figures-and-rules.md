# ADR-0008 — One year of government figures, carried forward, and the rules that use them

**Date:** 2026-12-22  
**Status:** Accepted. [ADR-0016](0016-government-figures-by-year.md) replaces the single year of figures with one entry per year; the rules stand.

---

## Context

The engine's tax tables, CPP and OAS amounts were 2024 figures. Tax brackets were carried forward to the current year with the plan's inflation, but CPP, OAS and the clawback threshold were not, so they stayed about two years behind. Several rules were missing or wrong:

- No Ontario surtax or Ontario Health Premium, no federal basic-amount reduction at high income, no Quebec abatement.
- No CPP, CPP2 or EI on pay, so working years kept too much money.
- OAS did not rise 10% at 75, and the clawback test left the OAS itself out of net income.
- The room for RRSP draws under the clawback threshold ignored pensions, rent and other income.
- The RRIF minimum was zero before 71 for early conversions, used the balance after the year's growth, and used the primary member's age for both spouses.
- In Monte Carlo and historical simulations, an account with its own return rate earned that rate in every trial, and Monte Carlo ignored the glide path.
- RRSP and TFSA contributions never rose, while every other amount followed inflation.
- The RRSP meltdown tool compared a yearly plan with cashing out the whole RRSP every year. The withdrawal comparison picked the lowest tax even when it left less money.

## Decision

- All published figures are for one year, `GOVERNMENT_FIGURES_YEAR` (now 2026), under names with no year in them. The projection carries all of them forward with the same index (`taxIndex`), CPP estimates entered by a person excepted, since those are in today's dollars.
- The rules above are modelled. `calculatePayrollContributions` applies to income typed Employment or Self-Employment; untyped income, including the older `employmentIncome` amount, is left as it was.
- Simulated returns move an account with its own rate by the same amount above or below that rate as the year is above or below the plan.
- The withdrawal comparison ranks by how long spending is covered, then by the estate after tax. The meltdown tool compares two full lifetimes of the RRSP in present value.

## Rationale

Figures from different years, or indexed differently, are wrong in ways that are hard to see. The tests check the Ontario results against the published 2026 combined marginal rates and payroll maximums.

## Alternatives Considered

| Option | Why Rejected |
|---|---|
| Keep a table per year | Only the latest year matters to a projection that starts today |
| 2027 figures | Not every province had published its credits and brackets when this was written |

## Consequences

- Results change for every plan. Working years keep less cash; retirement has higher CPP and OAS; Monte Carlo success rates fall for plans whose accounts have their own rates.
- Known simplifications: every bracket is indexed, although Ontario's $150,000 and $220,000 edges, Manitoba's and Prince Edward Island's brackets are not in law; Quebec's own payroll plans and senior credits, provincial low-income reductions and the federal top-up credit are left out; pension splitting, spousal ages for RRIF minimums and account ownership are unchanged.
- To update each year: replace the figures in `packages/shared/src/constants/canada.ts` and `packages/finance-engine/src/tax/canadian-tax.ts`, set `GOVERNMENT_FIGURES_YEAR`, and correct the published rates in `tests/government-rules.test.ts`.

## Review Date

Each January, when the CRA and provinces have published the year's figures.
