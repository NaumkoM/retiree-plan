# ADR 0020: A level retirement income, and what a plan needs to have one

**Date:** 2026-12-24  
**Status:** Accepted

---

## Context

A plan's income after retirement jumps when it is nobody's intention: spending follows a list of expenses that start and stop at different ages, and RRIF minimums push out more than is spent. ADR 0012 answers how much a household can spend, but at the plan's own return every year, before debt payments. People ask for something plainer: one steady amount after tax that lasts in most markets.

Three things about the plan also got in the way. Ages were always counted on the higher earner. CPP and OAS started at 65 unless someone changed them. And no withdrawal order could use RRSPs while no benefit is being paid and TFSAs once one is.

## Decision

- **`retirementIncome`** is a scenario parameter and a run's change (ADR 0018): what the household has to spend after tax in every retirement year, in today's dollars, in place of its recorded spending. Debt payments come out of it, so it stays level when a debt ends. Only the money that clears a debt early is on top. A survivor needs their usual share.
- **`findLevelIncome`** finds the highest such income that lasts in 95% of the market trials, or another share. Every amount is tried on the same markets, and a trial that lasts at one amount lasts at every lower one, so most trials run only once or twice. It uses 3,000 trials, since only the worst twentieth decide the answer; another set of markets moves it by one or two percent. The seed is fixed: an unchanged plan gives the same answer.
- `POST /projections/household/:id/level-income` runs it on the stored plan, with `changes`, and stores nothing. It takes several seconds, so it lets the API answer other requests between batches of trials.
- **`rrsp-then-tfsa`** is a new withdrawal order: cash, RRSP, TFSA until anyone in the household is paid CPP or OAS; cash, TFSA, RRSP from then on. The non-registered account is drawn on only when the rest is gone: when money was borrowed to invest in it, a sale spent on living costs that share of the loan's interest deduction. RRIF minimums still come out. A run's changes can name an order.
- **`Household.primaryMemberId`** is whose ages the plan counts in. Null, or someone since removed, means the higher earner, as before. `PUT /households/:id` sets it, and refuses fields it does not know.
- **CPP and OAS start at 70** when a scenario does not say. Scenarios that do say keep their ages.

## Consequences

- Choosing another primary member moves every age that counts on them: the scenario's retirement age and each expense's start and end. Those are stored as numbers and are not converted.
- When RRIF minimums are more than the level income needs, the rest is saved, so taxable income can still rise. The income to spend does not.
- "Lasts" includes the years before retirement, as in every simulation. A plan that already falls short there has no level income.
- All RRSP-like money is one pot. A locked-in account (LIRA, LIF) has yearly limits and an earliest age that the engine does not check.
