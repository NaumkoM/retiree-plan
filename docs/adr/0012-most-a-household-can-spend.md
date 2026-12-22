# ADR-0012 — The most a household can spend in retirement

**Date:** 2026-12-22  
**Status:** Accepted

---

## Context

A projection answers "does this spending last?". People more often ask it the other way round: how much can we spend? Finding out meant editing the expenses and running the plan again until it only just worked.

## Decision

- `findMaxSpending` (`packages/finance-engine/src/optimization/max-spending.ts`) scales the plan's spending from retirement on, runs the full projection, and searches for the largest amount that is paid for every year and leaves `leaveBehind` after tax. Spending before retirement stays as planned.
- Two shapes: level, and more early on (85% from age 75, 75% from 85). They replace the plan's own spending phases in retirement; flexible spending is off, since it would change the amount being solved for.
- Each answer comes with the amount for returns one point lower and for five more years of life, the same checks as the next moves (ADR 0011).
- `POST /projections/household/:id/max-spending` runs it on the stored plan and changes nothing.

## Consequences

- The amount assumes the plan's return every year. A bad first decade can make it too high, which is why the lower amounts sit beside it. The simulations show the odds for a chosen amount.
- Property is not spent unless the plan sells it.
- Every expense scales together. A cost that can't change, such as property tax, is assumed to fit inside the total.
- A gap before CPP and OAS start can hold the whole answer down, because the amount must be paid for in every year.
