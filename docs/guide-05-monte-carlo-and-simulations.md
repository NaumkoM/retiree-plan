# Monte Carlo Simulations and Backtesting

## Purpose and Role

The deterministic projection engine gives a single answer: "if everything plays out exactly as assumed, here is what happens." But markets don't follow a fixed return rate. Sequence-of-returns risk — getting a bad sequence of years right at retirement — can permanently impair a plan even if the long-run average return is exactly as expected.

The simulations module answers: "**How likely is this plan to succeed across a realistic range of market outcomes?**"

**Engine files:**
- `packages/finance-engine/src/simulation/` — Monte Carlo, backtest, guardrails and heatmap cells
- **API module:** `apps/api/src/projections/`
- **Frontend:** `apps/web/src/pages/SimulationsPage.tsx`

---

## Monte Carlo Simulation

### What it does

Monte Carlo runs the cash-flow projection hundreds or thousands of times. Each trial uses a **different pseudo-random sequence of annual return rates**, drawn from a distribution based on historical market data. The result is a probability distribution of outcomes — specifically, what fraction of trials end with money remaining at the target age (the "success rate").

### How return sequences are generated

The Monte Carlo tab draws each year's return from a normal distribution with the scenario's expected return and volatility. The Historical Scenarios tab instead draws single past years at random, any of them more than once.

Where returns come from, which accounts follow them and how a plan is run through them are all in `simulation/markets.ts` (ADR 0030).

### Success rate definition

A trial is a "success" if every year of the plan is paid for. The success rate is:

```
successRate = (trials with no short year) / totalTrials × 100%
```

A success rate of 90% means 900 of 1,000 simulated futures ended without the household running out of money. Common planning targets:
- **95%+:** Very conservative; likely leaving significant wealth behind
- **85–95%:** Typical "good plan" range
- **70–85%:** Acceptable; may require some spending flexibility
- **Below 70%:** Plan needs adjustment — retire later, save more, or spend less

### Fan chart (cone chart)

The fan chart on SimulationsPage shows the distribution of outcomes as a probability cone:
- **Dark center band:** Median outcome (50th percentile)
- **Medium band:** 25th–75th percentile range
- **Light outer band:** 10th–90th percentile range
- **Individual thin lines:** A sample of individual trial paths

The visual intuition: the cone widens over time because uncertainty compounds. Near-term projections are tighter; distant outcomes have a wide range.

---

## Historical Backtesting

### What it does

The backtest runs the household's own plan once for every start year in the stored returns (1970 to 2024). Returns are the plan's own until the retirement age, then the real ones from the start year on, for a mix of 60% stocks and 40% bonds that every account but cash holds. A rate set on a single account counts only until retirement. Years past the end of the record use average returns, and the answer's `dataConstrained` says when that happened. Inflation stays at the scenario's rate.

### Why it's different from Monte Carlo

Monte Carlo generates synthetic sequences. Backtesting uses actual history. Backtesting is more conservative in some ways (it includes the real 1974, 2000 and 2008 sequences) but limited by the 55 years of data.

The system presents both because they're complementary:
- Monte Carlo covers more scenarios (synthesizes beyond historical)
- Backtesting is more viscerally real ("your plan would have failed if you retired in 1968")

### Backtesting chart

The backtesting timeline on SimulationsPage shows each historical start year as a bar colored by outcome:
- **Green:** Every year was paid for
- **Red:** A year could not be paid for

---

## Guyton-Klinger Guardrails

### What it does

The base projection spends what the plan says. The guardrails start from what the plan takes from savings each year, after tax, pensions, CPP and OAS, and run it through one made-up series of markets:

- **Capital preservation rule:** a withdrawal over 7% of savings is cut by 10%
- **Prosperity rule:** a withdrawal under 4% rises by 10%, once savings are a fifth above where retirement started

### Why it increases success rates

A rigid "I will always spend $80,000 inflation-adjusted" plan has a fixed spending trajectory. In bad years, this depletes the portfolio faster, causing a death spiral. Guyton-Klinger introduces spending flexibility: in bad markets, you spend a bit less; in good markets, you spend a bit more. This dramatically improves success rates compared to rigid inflation-adjusted spending.

**Engine location:** `packages/finance-engine/src/simulation/plan-simulations.ts`

---

## Simulation Performance

Running 1,000 Monte Carlo trials × a 30-year projection = 30,000 engine calls. The engine is designed to run this in under 2 seconds (performance benchmark: `packages/finance-engine/src/simulation/__benchmarks__/`).

Key performance decisions:
- The engine is pure TypeScript with no I/O — no async overhead
- The projection loop avoids object allocations inside the inner loop
- The heatmap asks for one cell per request (200 trials), so the server is free in between
- The simulations API endpoint accepts a numeric `seed` for reproducible results in tests

---

## Simulation API Endpoints

Every route builds its input from the stored household (ADR 0017). `scenarioId` is optional; without it the first scenario is used.

```
POST /projections/household/:id/monte-carlo           { scenarioId, trials, seed? }
POST /projections/household/:id/backtest              { scenarioId }
POST /projections/household/:id/guardrails            { scenarioId }
POST /projections/household/:id/success-with          { scenarioId, equityFraction, spendingShare }
POST /projections/household/:id/historical-scenarios  { scenarioId, equityAsset, bondAsset, equityFraction, trials }
```

Monte Carlo answers in future dollars with its `inflationRate`. The others answer in today's dollars.

---

## SimulationsPage: What Each Section Shows

1. **Success rate gauge** — large percentage number with color coding (red/yellow/green) and a brief description of what that means in plain language
2. **Percentile table** — P10, P25, P50, P75, P90 balances at each projected age
3. **Fan/cone chart** — the D3 spread visualization of all trial outcomes
4. **Backtesting timeline** — historical window success/failure bars
5. **Guyton-Klinger** — savings and withdrawals with the guardrails
6. **Heatmap** — how often the plan is paid for at other levels of spending and shares of stocks

---

## AI-Assisted Coding Quick Reference

**When changing the return distribution model:**
- Both samplers, normal and drawn from history, are in `packages/finance-engine/src/simulation/markets.ts`
- A new question about markets makes its own `Markets` and hands them to `marketRuns`. Set `oneMixFrom` when the returns are one mix's, not the plan's own

**When adding a new withdrawal strategy:**
1. Create a new file in `packages/finance-engine/src/simulation/`
2. Export a function with signature `(input: CashFlowInput, strategyParams: T) => SimulationResult`
3. Add an API endpoint in `apps/api/src/simulations/simulations.controller.ts`
4. Add a tab or section on SimulationsPage to display the results

**When adding a new chart type to SimulationsPage:**
- Each chart is a separate D3 component in `apps/web/src/components/charts/`
- SimulationsPage renders them conditionally based on which tab is active
- All charts accept already-computed data from the API — no calculation in the chart components

**What NOT to do:**
- Do not run Monte Carlo trials in the main API thread on a large trial count — consider streaming results or running in a NestJS background worker for production
- Do not hardcode historical return data in the engine — it lives in a data file loaded by the simulation module
- Do not set the trial count below 500 for production use — 1,000 is the minimum for stable percentile estimates
