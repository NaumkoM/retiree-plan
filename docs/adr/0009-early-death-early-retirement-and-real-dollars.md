# ADR-0009 — One spouse dying early, CPP after an early retirement, overspending and today's dollars

**Date:** 2026-12-22  
**Status:** Accepted

---

## Context

Four gaps made projections look better than they are, or hard to read:

- Both spouses always reached the end of the plan, so it never showed the hardest case for a couple: one person's pensions stop and the survivor is taxed alone.
- A CPP estimate "at 65" assumes work until 65. A plan to retire at 55 used it in full.
- Before retirement only cash could pay for overspending. Once cash ran out, the rest of the gap disappeared from the projection.
- Every result was in future dollars, so an amount 40 years out looked more than twice its worth.

## Decision

- **`survivorCase`** (input) names a member and the last age they reach. From the next year their pay, CPP and OAS stop; the survivor gets the CPP survivor's pension, 60% of the late person's pensions (`pensionShare`), their other income and every account, untaxed as a spouse's rollover; contributions stop; spending falls to 70% (`spendingFactor`); `lifeInsurance` is paid into cash. It needs members with ages and a second adult. A scenario can carry it in its parameters; there is no form for it yet.
- **CPP estimates are reduced for the years not worked.** CPP averages earnings from 18 and leaves out the lowest 17% of months. Work is taken to start at 22, so about four missing years cost nothing and each further one about 2.5%. It applies only when the plan shows work income that ends, and not to a `cppBenefitFraction`, which already says how much was earned.
- **Gaps before retirement are paid from savings**: cash, non-registered, TFSA, then RRSP. A year that still cannot be paid counts as running short at any age, in the projection and in the simulations.
- **The Projections page shows today's dollars**, with a switch back to future dollars. The engine and the API still return future dollars; `inTodaysDollars` converts them.

## Consequences

- Monte Carlo success falls for plans that spend more than they earn before retiring.
- The combined CPP rule for a survivor is simplified to a cap at one maximum retirement pension. The Allowance for the Survivor and the CPP death benefit are left out.
- A person who started full-time work well after 22, or who raised children at home, has a CPP estimate the reduction does not fit exactly. Their own figure from Service Canada for the planned stop age, given as the estimate of a person with no work income, avoids it.
