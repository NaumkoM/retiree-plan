# ADR 0019: TFSA contributions stay within the room

**Date:** 2026-12-23  
**Status:** Accepted

---

## Context

The projection repeated the recorded TFSA contribution every working year. A household catching up on old room can put in several times the yearly limit for a few years, and the plan carried that on until retirement. That is more than the rules allow, and all of its growth went untaxed.

## Decision

- The engine takes the household's unused room and how many people get a yearly limit (`tfsaRoom`). Contributions stop at the room.
- Each January adds one limit per person, indexed past the last announced year, plus what was withdrawn the year before.
- Money that does not fit goes to the non-registered account, when it is there after tax and spending.
- The stored plan sends the room when every adult has one recorded. If one is missing, contributions are not limited, as before.
- Room is counted for the household, not per person, because a couple can give each other money to contribute.

## Consequences

- Savings are lower and tax is higher for a plan whose contributions are above the yearly limit. Other plans don't change.
- RRSP contributions are still not limited.
