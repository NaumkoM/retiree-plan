# ADR 0018: Ask the stored plan a question with changes of its own

**Date:** 2026-12-23  
**Status:** Proposed

---

## Context

An outside caller such as Evergreen can run any stored scenario (ADR 0005, ADR 0015), but only a stored one. To try "what if we both stop at 55 and spend less", it had to save a scenario first, once for every idea. The web pages can show edits before they are saved because they build the input themselves, which an outside caller must not do.

## Decision

- **`changes` in the body** of the household `cash-flow`, `monte-carlo` and `readiness-score` routes. It holds scenario parameters laid over the named scenario for that run: `retirementAge`, `memberRetirementAges`, `lifeExpectancy`, `expectedReturnRate`, `inflationRate`, `cppStartAge`, `oasStartAge`, `memberBenefitStarts` and `recordChanges` (ADR 0014).
- **`memberBenefitStarts` is a new scenario parameter**: the ages one member starts CPP and OAS, by member id. The engine could already start each person at their own age, and the next moves used it, but a scenario could only set one age for everyone.
- **Asking with changes gives the same answer as storing them.** `withPlanChanges` merges ages, benefit starts and record changes id by id, and the shared builder does the rest.
- **Nothing is stored.** Saving stays a write to `/scenarios`.
- **A change that cannot take effect is refused with 400**: an unknown name, a value out of range, or an id that is not in the plan. A stored scenario still ignores a deleted id, since the household did not just ask for it.
- **`cash-flow` answers the `changes` it applied**, or null, so a caller can tell a build with this from an older one that ignores the field.

## Consequences

- A caller can offer controls over the plan without a copy of its rules.
- The other household routes (next moves, highest lasting spending, retirement ages and the simulations) still answer for stored scenarios only.
