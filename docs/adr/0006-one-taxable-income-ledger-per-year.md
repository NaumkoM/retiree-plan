# ADR-0006 — One taxable-income ledger per projection year

**Date:** 2026-12-20  
**Status:** Accepted

---

## Context

`runCashFlowProjection` worked out a year's taxable income in several places: the first estimate, the OAS clawback test, each member's income before OAS, the household's final tax, and the older one-person path. Each site added up its own list of items (employment, other income, CPP, RRSP draws, RRSP deductions, capital gains, deductible interest). The lists had drifted:

- The clawback income left out the RRSP deduction, so working seniors who contribute were clawed back on income they were not taxed on.
- The one-person path left the RRSP deduction out of the member's income.
- The 50% capital-gains inclusion rate and the OAS clawback threshold were typed as numbers in several files.
- The household's final tax used the starting province, not the province for that year, so a planned move never changed household tax.

## Decision

Each year builds one list of `IncomeLine`s (kind, household amount, amount per member). Every site reads from it:

- `householdTaxableIncome(lines, leaveOut?)` for the household,
- `memberIncome` / `memberTaxableIncome(lines, memberId, leaveOut?)` for a person,
- `sharedLine` splits a household amount by member share; `memberLine` takes known per-member parts.

A new kind of income is added once, as a line, and reaches the estimate, clawback and tax together. `CAPITAL_GAINS_INCLUSION_RATE` lives in `@retiree-plan/shared` beside `OAS_2024`, and the engine (cash flow, RRSP meltdown, expat) reads both from there. The household tax call uses the year's resolved province.

## Rationale

The bugs above were all "one site forgot an item". With one ledger there is nothing to forget, and the helpers can be tested alone.

## Alternatives Considered

| Option | Why Rejected |
|---|---|
| Fix each site's sum in place | Leaves five lists to drift again |
| A full year-step policy split (review candidate R5) | Larger change; the ledger is the part that removes the drift and R5 can build on it |

## Consequences

- Results change for working seniors who contribute to an RRSP (lower clawback) and for plans with a province change (tax follows the move). The three province-change tests that failed on main now pass.
- The three plan-completeness test failures on main are unrelated and still fail.
