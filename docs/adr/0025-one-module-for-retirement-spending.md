# ADR 0025: One module says what retirement spending is

**Date:** 2026-12-26  
**Status:** Accepted

---

## Context

A plan holds its spending in several fields that interact: one yearly amount or recorded expenses, phases that scale them, `retirementIncome` (ADR 0020), which takes the place of all of those from retirement on, flexible spending, and spending rules (ADR 0022). Each tool that asks "what if they spent more, or less, or on something else" rewrote those fields itself. When `retirementIncome` arrived, only the level income search knew that it wins. In a plan that stores one, the others changed fields nothing read: any goal looked paid for, highest spending ran to its search limit, the heatmap showed the same success at every spending level, and the "spend less" move disappeared.

## Decision

- **`projection/retirement-spending.ts` is the only module that knows which field wins.** The yearly step reads spending through it. Tools ask it to scale retirement spending, give it another shape, set an amount, or add a cost, and get a plan back. Each works however the plan states its spending.
- **An expense can be `onTopOfIncome`:** paid as well as a level income. It is how a goal's cost reaches such a plan.
- **Scaling a level income scales all of it,** debt payments included, because that is what the amount means. The highest-spending search turns a level income into ordinary spending first, since its answer leaves debt payments out.

## Consequences

- Results change only for plans that store `retirementIncome`, with two small exceptions that forgot a field before: a yearly retirement goal now counts expenses that do not rise with prices at what they are worth by then, and the cash kept back for half a year's spending follows a phase or level income already in effect.
- A new spending field is added in this module, and `tests/retirement-spending.test.ts` runs every tool on every way of stating spending.
