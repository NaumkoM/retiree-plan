# ADR-0013 — Goals are paid for in priority order inside the plan

**Date:** 2026-12-22  
**Status:** Accepted

---

## Context

Goals had an amount, an age and a priority, and nothing used them together. `evaluateGoals` checks each goal alone against net worth, so three goals of $100,000 all pass on the same $100,000, and none of them costs the plan anything. No page showed even that.

## Decision

- `fundGoals` (`packages/finance-engine/src/goals/goal-funding.ts`) puts each goal into the household's own `CashFlowInput`, in order, and runs the full projection. A goal stays in only when every year is still paid for, and the next goal is measured with it in place.
- **Order:** essential before discretionary, then the soonest target age, then the order entered.
- **What each category means:** a purchase or lifestyle goal is a one-time cost at its age. Retirement income is a yearly amount from its age (or retirement) to the end, where the plan spends less than that. A legacy goal is what must be left after tax at the end of the plan.
- A goal that can't be paid for in full is left out, so its money stays available to the next one. The answer says how much would fit, and the first later age (within 15 years) at which a one-time goal fits whole.
- A purchase with no age can't be placed in the plan and says so.
- Flexible spending is off while goals are checked, because it would smooth a one-time cost away.

## Alternatives Considered

| Option | Why Rejected |
|---|---|
| Goals as a new engine input | The engine already takes dated expenses; a second path would have to repeat its tax and withdrawal rules |
| Pay for part of each goal | Half a cottage helps nobody, and it takes money from goals that could be met |

## Consequences

- "Paid for" assumes the plan's return every year. Each paid-for goal also says whether it holds with returns one point lower.
- Two priority levels and the date decide the order. Ranking goals by hand would need a stored rank.
- A goal already entered as an expense would be counted twice.
