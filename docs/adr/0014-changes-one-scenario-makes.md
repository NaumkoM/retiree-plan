# ADR 0014: A scenario can change retirement ages and records for itself

**Date:** 2026-12-22  
**Status:** Accepted

---

## Context

A scenario's `retirementAge` moves only the primary member. Every other member kept the age stored on their record, so "we both stop at 55" could not be compared with "we both stop at 65" in one plan. The rest of the plan was shared too: a workplace pension is smaller for someone who leaves early, and extra travel starts when retirement does.

## Decision

- Two optional scenario parameters:
  - `memberRetirementAges`: retirement age by member id, for members other than the primary one.
  - `recordChanges`: a new `annualAmount`, `startAge` or `endAge` for an income or expense, by its id.
- `applyScenarioChanges` (`packages/finance-engine/src/projection/household-input.ts`) returns copies of the members and expenses with the changes made. `buildHouseholdProjection` applies it first, so every caller of the shared builder gets it. The plan report applies it for each scenario.
- The primary member is chosen from the stored incomes, before the changes, so a scenario never switches whose ages the plan counts in.
- An id that no longer exists is ignored.

## Consequences

- Scenarios without these parameters give the same results as before.
- The Scenarios page keeps the values when a scenario is saved, but has no fields for them yet.
- The Dashboard and Earliest Retirement pages build their own input and use the stored ages.
