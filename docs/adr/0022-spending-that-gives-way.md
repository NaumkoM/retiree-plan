# ADR 0022: Retirement spending can give way to low savings and to age

**Date:** 2026-12-24  
**Status:** Accepted

---

## Context

A level income that lasts in 95% of markets (ADR 0020) is set by the worst few. In most markets it leaves a great deal unspent. A household that agrees to spend a little less when its savings are low, or later in life, can start higher.

`flexSpending` does not do this. It limits how much planned spending changes from one year to the next, and never looks at savings.

## Decision

- **`spendingRules`** is a scenario parameter and a run's change (ADR 0018), with two rules. Null or missing means off.
  - `badMarkets: { cut, below }`: spend `cut` less in any year that opens with savings, less debts, under `below` of what they were when retirement began, after inflation.
  - `later: { cut, fromAge }`: spend `cut` less from the primary member's `fromAge` on.
- Both cut what the household lives on, never its debt payments. When both apply, one is taken off what the other leaves. They apply to its own spending and to `retirementIncome`.
- A run's `spendingRules` replace the scenario's whole, so a rule left out is off.
- **The level income is the full amount, before either cut**, and `rules` says what living with them is like: spending in poor, middling and good markets at each age, with and without debt payments, and how often the bad-market cut applies.
- **The answer is checked in every market.** The search assumes that a market which pays for one amount pays for every lower one. With a cut that depends on savings that can fail: a higher amount can bring the cut sooner and last where a slightly lower one does not. So the amount found is run through every trial, and lowered until enough of them last.
- `GET /households/:id` lists `planFeatures`, so that an outside caller can tell what a build does before it asks.

## Consequences

- The cut follows savings, not markets. A plan that means to spend its savings down will reach it even in ordinary markets.
- A cut starts the year after savings fall and ends the year they are back above the line, so it can come and go around it.
- After a death, savings are still compared with what the couple had.
- Checking the answer adds one run through the trials to the level income, only when there are rules.
- The most a household can spend (ADR 0012) and its goals (ADR 0013) leave the rules out. The first has shapes of its own, and a rule would cut the cost of a goal.
