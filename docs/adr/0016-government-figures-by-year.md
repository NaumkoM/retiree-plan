# ADR-0016 — Government figures by year, switching on January 1

**Date:** 2026-12-22  
**Status:** Accepted

---

## Context

ADR 0008 kept one year of published figures, to be replaced each January. The 2027 tax figures were all published by mid-December 2026, but replacing 2026's early would change every 2026 result, and waiting means someone has to make the change on January 1.

Not everything is published together. On December 22, 2026 Service Canada had not posted the 2027 CPP maximums or the January 2027 OAS dollar amount.

## Decision

- Each year has its own entry: federal figures in `packages/shared/src/constants/government-figures.ts`, provincial ones in `packages/finance-engine/src/tax/provincial-figures.ts`. Rules that do not change by year stay in `canada.ts` (`CPP_RULES`, `OAS_RULES`, `RRSP_RULES`).
- `governmentFigures(year)` and `provincialFigures(year)` return that year's figures, or the latest before it. The year defaults to today's, so a new entry can be added early and takes over on January 1.
- A projection uses the figures of the year it starts in and carries them forward with the plan's inflation, as before.
- Only published amounts are entered. A CPP maximum that is not out yet keeps last year's amount and its year (`benefitAmountsYear`), and the projection carries it forward from that year. OAS keeps the latest published quarter.
- A past year's entry is not updated for a new year.

## Rationale

Results for 2026 are the same before and after this change, and the switch needs no release on a holiday.

## Alternatives Considered

| Option | Why Rejected |
|---|---|
| Replace the 2026 figures now | Changes 2026 results |
| Replace them on January 1 | Needs someone to do it that day |
| Use 2027 figures for the 2027 year of a projection started in 2026 | Changes results people have now, for a few days' gain |
| Enter estimates for the CPP and OAS amounts | They would look like published figures |

## Consequences

- Every plan's results change on January 1, 2027: brackets rise 2.6% federally and 2.1% in Ontario, and the base CPP rate falls from 4.95% to 4.75%.
- Until the 2027 CPP maximums are entered, CPP that is worked out from the maximum uses the 2026 amount raised by the plan's inflation. A person's own CPP estimate is not affected.
- Finance-engine tests run on a fixed day in 2026 (`tests/setup.ts`), so they do not break when the year turns.

## Review Date

January 2027, to enter the CPP and OAS amounts; then each December, when the CRA publishes the next year.
