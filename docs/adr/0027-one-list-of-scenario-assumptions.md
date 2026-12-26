# ADR 0027: One list of what a scenario assumes

**Date:** 2026-12-26  
**Status:** Accepted

---

## Context

A scenario is stored as JSON, and the names in it were written down in five places: a schema in the shared package, the Scenarios page, the changes one run may make (ADR 0018), the projection builder and the plan checklist. Nothing compared them. The schema was never used and had drifted: four of its names (`realReturnRate`, `rrifConversionAge`, `flexSpendingEnabled` and its two limits) were ones the builder never read, and three that are read were missing (`volatility`, `equityFraction`, `nonRegIncomeYield`). The API stored any object at all, so a misspelled or outdated name was saved and then silently ignored. The test household's own scenarios set `expectedReturn`, and every projection of them used the default return instead. Seven pages and modules each parsed the JSON for themselves.

## Decision

- **`scenarioParametersSchema` in the shared package is the list.** It has the names the builder reads, their limits and no defaults. The changes one run may make are picked from it.
- **`projection/scenario-assumptions.ts` in the finance engine is the one module that handles them**: reading stored JSON, checking what is about to be stored, what a new scenario starts from, laying one run's changes over a scenario, and saying when a change would do nothing.
- **Stored scenarios always load.** Names they have had are read as today's (`expectedReturn` is `expectedReturnRate`), null means not set, and a name nothing reads is left out.
- **Saving is checked.** An unknown name or a value out of range is refused with 400 and a line for each. An unknown name the scenario already held is dropped, so an old scenario can still be edited. So is `province`, which the Scenarios page used to save and nothing read: each person's own province applies.
- **Two more changes to a run are refused**, because they did nothing: what a debt's spare savings do when the debt is not linked to an account, and a retirement age for the person the plan counts by given in `memberRetirementAges`.

## Consequences

- A new assumption is added to the schema and the builder. A test fails when the projection does not read one that is on the list.
- A stored scenario that used an old name now gets the figures it asked for.
- Outside callers that store a scenario can get a 400 where they were answered 200 before.
