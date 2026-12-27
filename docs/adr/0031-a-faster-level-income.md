# ADR 0031: The level income runs only the markets that matter, on its own thread

**Date:** 2026-12-27  
**Status:** Accepted. Replaces the pausing in ADR 0023; its kept answers stay.

---

## Context

One level income (ADR 0020) took about 50 seconds on a home server, and a page that shows it needs two: with debt payments and after them. It ran the plan through about 6,400 markets, though only the worst twentieth of 3,000 decide the answer. It also ran on the thread that answers requests, so it paused for them (ADR 0023) and two level incomes took turns.

## Decision

- **Markets are run hardest first.** A simple sum, without tax or accounts, puts each market in order of what it could pay for a year. An amount fails as soon as more than a twentieth of the markets have failed. It lasts once 5% of the markets in a row have paid for it, and the final answer has to pass 25% in a row. The easier markets after them are taken to last.
- **The search starts next to the answer**: at what the markets around the twentieth hardest pay for.
- **Tax and OAS are prepared once per person and year.** Settling a year asks for them hundreds of times with only the income changed. The figures are the same to the cent.
- **Each level income gets a thread of its own, at most two at once.** Requests are answered meanwhile, so nothing has to pause and `marketRuns` is a plain loop again.
- **40 answers are kept instead of 12**, enough for a few scenarios asked several ways.

## Consequences

- On a made-up family the two questions together went from 21 to 4 seconds on the same machine.
- The order is close to right, not proven, so a market far down the list could fail unseen. With a shorter row and a cruder order, one of 120 random plans came out $800 too high. With these rules, 176 random plans gave exactly the answer that running every market gives. A plan with spending rules (ADR 0022) is still checked in every market.
- A level income uses a second or third processor core while it runs.
