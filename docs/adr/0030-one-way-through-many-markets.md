# ADR 0030: One way to run a plan through many markets

**Date:** 2026-12-26  
**Status:** Accepted

---

## Context

Level income, Monte Carlo, historical scenarios and the backtest each had their own loop over markets. They disagreed about accounts with a rate of their own. Given a market return, the yearly step moves such an account by as much as the market is above or below the plan's return. That is right for made-up markets, which are the plan's own returns going up and down. It is wrong for returns that belong to a chosen mix of stocks and bonds: an account set at 8% in a 6% plan earned two points more than the recorded market, every year.

ADR 0017 says such rates do not apply in the backtest or the heatmap. Only the heatmap followed it. On a test couple, changing one account's rate from 2% to 8% moved the first window's end balance from $1.5M to $4.6M.

## Decision

- **`simulation/markets.ts` owns the loop, the random numbers and the count of markets a plan lasts in.** A tool brings its markets and keeps what it needs from each run.
- **The markets say whose returns they are.** `oneMixFrom` is the age from which every account but cash earns one mix's return and rates set on accounts are left out. Without it, the returns are the plan's own.
- **The backtest uses one mix from retirement on.** Before that its returns are the plan's own, rates on accounts included, so it retires with the savings every other page shows.
- **Historical scenarios and the heatmap use one mix from today on**, because theirs is a mix someone picked for the whole plan.
- **The loop can pause, but only the level income does.** ADR 0023 is unchanged.

## Consequences

- Backtest and historical scenario results change for plans with a rate set on an account. Monte Carlo, level income, the readiness score and the heatmap do not change.
- For someone not yet retired, a rate set on an account still moves the backtest, through what is saved by retirement.
- Guardrails follow one made-up run of their own simple savings model, so they share only the random numbers.
