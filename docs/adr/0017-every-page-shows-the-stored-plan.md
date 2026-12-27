# ADR 0017: Every page shows the stored plan

**Date:** 2026-12-23  
**Status:** Accepted

---

## Context

ADR 0015 left four places building their own engine input in the browser: the Dashboard, Earliest Retirement, Simulations and the plan report. Each read a few stored fields and filled the rest with constants. The Dashboard spent 70% of pay whatever the recorded expenses were. Simulations used a fixed spending figure and return when a scenario lacked one, and only the first member's pay. Earliest Retirement stopped the spouse's pay too when it moved one person's age.

Backtesting and Guyton-Klinger were small calculations of their own, with no tax, pensions, CPP, OAS, debts or a second person. The heatmap varied a withdrawal rate that a full plan does not have.

## Decision

- **No page builds engine input from stored data except Projections, Compare and Household, which use the shared `buildHouseholdProjection`** because they show edits before they are saved. The rest ask the household routes.
- **New routes on `/projections/household/:id`:** `retirement-ages`, `backtest`, `guardrails`, `success-with` and `historical-scenarios`. The raw routes for backtest, Guyton-Klinger, readiness score and historical scenarios are gone.
- **A backtest is the plan itself**, run with past returns from the retirement age on. Years past the record use average returns, and the answer says so.
- **Guardrails start from the withdrawals the plan makes**, after tax and other income.
- **The heatmap varies retirement spending, as a share of the plan, and the share in stocks.** One request answers one cell, so the server is never held for the whole grid.
- **Pages show today's dollars, and "runs short" means a year the plan can't pay for.** Net worth at or below zero is not the test, since a mortgage can cause it.

## Consequences

- The Dashboard, Projections, Earliest Retirement at the planned age and the report show the same savings and the same first short year.
- Figures on the four pages change for anyone whose plan differs from the old constants.
- The backtest keeps inflation at the scenario's rate, so the 1970s test returns but not prices.
- Rates set on single accounts do not apply in the backtest or the heatmap, which give every account one mix. [ADR 0030](0030-one-way-through-many-markets.md) made that true of the backtest, from retirement on.
- The heatmap takes longer than before, because each cell runs the full plan 200 times.
- The plan report is prepared when someone asks for it. It used to run 1,000 trials per scenario on every page load, and other pages waited.
