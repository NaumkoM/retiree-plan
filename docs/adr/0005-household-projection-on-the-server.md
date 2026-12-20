# ADR-0005 — One household-to-projection builder, also run on the server

**Date:** 2026-12-20  
**Status:** Accepted

---

## Context

`POST /projections/cash-flow` takes a fully built engine input. Every caller built it: the web app about eight times (each copy dropping different fields), and outside callers such as Evergreen a ninth time. Fixes such as counting every RRSP contribution had to be repeated in each copy, and an outside caller's numbers could differ from the screens.

## Decision

- The builder lives in `packages/finance-engine/src/projection/household-input.ts`: `buildHouseholdProjection(household, scenarioParameters, expenses, { today })` returns the engine input and the accounts left out (ADR 0004). The web's `utils/buildProjectionPayload.ts` re-exports it.
- The API runs a household's own plan: `POST /projections/household/:householdId/cash-flow`, `/monte-carlo` and `/input`, each taking an optional `scenarioId` (default: the household's first scenario). The household must belong to the signed-in user.
- The raw `/projections/*` routes stay for what-if inputs that are not stored.
- Pages move to the builder one at a time: Projections, Compare and the sidebar summary use it now.

## Consequences

- An outside caller asks for the household's plan by id and gets exactly what the Projections page runs, including members, debts and the per-person account shares.
- The Projections page now also sends the per-person account shares it used to leave out.
- Dashboard, Earliest Retirement, Simulations and plan export still build their own inputs (with the shared account pools) until they are moved.
