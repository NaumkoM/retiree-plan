# ADR-0011 — Best next moves: measure every change with the full projection

**Date:** 2026-12-22  
**Status:** Accepted

---

## Context

The insight cards put a dollar figure on their advice with rules of thumb (a share of the RRSP, a flat amount for each clawback year). The figures don't come from the household's plan, can't be compared with each other, and count the same saving twice when two pieces of advice overlap. The withdrawal comparison does run the plan, but for one question only.

## Decision

- `findNextMoves` (`packages/finance-engine/src/optimization/next-moves.ts`) turns each change into a changed `CashFlowInput`, runs the whole projection, and compares it with the current plan. Kinds of move: CPP and OAS start age for each adult, withdrawal order, early RRIF conversion, paying off each debt, filling TFSA room, investing spare cash, investing the yearly surplus, working a year longer, and spending 5% less in retirement. For each kind and person only the best value is offered.
- **Ranking:** spending the plan can pay for comes first, then the estate after tax. All amounts are in today's dollars. A move that improves neither by $1,000 is not shown.
- **Overlap:** the caller sends the ids of accepted moves. They are applied in order and everything else is measured on top of them.
- **Affordability:** a debt payoff that savings outside RRSPs can't cover is listed as out of reach with the reason. Moves that use cash leave half a year of spending in the bank.
- **Two checks:** each move is run again with returns one point lower and with five more years of life, and says whether it still helps.
- Moves that change how the household lives (work, spending) are marked, because they always look good next to the others.
- `POST /projections/household/:id/next-moves` runs it on the stored plan. Accepting a move changes nothing in the stored plan; the page keeps the ids in its address.

## Alternatives Considered

| Option | Why Rejected |
|---|---|
| Correct the insight formulas | They would still ignore the rest of the plan and overlap |
| Search every combination at once | Thousands of projections, and an answer nobody can check step by step |
| Rank by lifetime tax | Paying less tax can go with having less money (ADR 0008) |

## Consequences

- One request runs about 50 to 80 projections, roughly a second of server time.
- Accepting moves one at a time finds a good plan, not always the best one: two moves that help only together are missed.
- The moves are as good as the plan. TFSA room and cost basis must be entered for the moves that depend on them.
- Not covered: the penalty for breaking a mortgage, the death of one spouse (unless the scenario has a survivor case), and pension increases for extra years of service.
