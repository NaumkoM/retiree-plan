# ADR 0015: The stored plan holds everything a household run needs

**Date:** 2026-12-22  
**Status:** Accepted

---

## Context

ADR 0005 gave the API a household's own plan by id, but Evergreen kept building its own input. Running both builders on the household's real plan gave the same input but for one field: Evergreen taxed the dividends and interest the non-registered accounts pay each year, which it knows from its records, and nothing here did. On that plan it moved savings at 65 by about 5%, and the highest lasting spending by about 6%.

The comparison found three more gaps. The builder ignored a scenario's custom withdrawal order. An outside caller could not ask about an early death on the stored plan. The readiness score had no household route, and its market trials ignored the scenario's volatility and changed from run to run.

## Decision

- **`Account.annualInvestmentIncome`**: dividends and interest paid over the last 12 months. The builder divides the non-registered accounts' total by their balance and sends it as `nonRegIncomeYield`. A scenario's own `nonRegIncomeYield` comes first, 0 included, and a scenario with a tax allowance (`nonRegTaxDragRate`) uses only that.
- **The custom withdrawal order is sent** when the strategy is `custom`.
- **`survivorCase` in the body** of the household `cash-flow`, `monte-carlo` and `readiness-score` routes asks what happens if one adult dies early. It is checked against the shared contract and the household's members, and never stored.
- **`POST /projections/household/:id/readiness-score`** uses the scenario's volatility and takes a `seed`.
- **`cash-flow` also answers `primaryMemberId` and `defaultsUsed`**, so a caller can say whose ages the plan counts in and what was assumed without repeating the builder's rules.

## Consequences

- Next moves, highest lasting spending, goals, Projections and Compare count the yearly tax as soon as an account records its investment income. Evergreen's sync fills it in; there is no field on the Accounts page yet.
- Dashboard, Earliest Retirement, Simulations and the plan report still build their own inputs, so they do not count it. [ADR 0017](0017-every-page-shows-the-stored-plan.md) moved them.
- New accounts created through the API also keep the `costBasis` they are sent. Before, only an update did.
