# ADR 0028: One check of whose record it is

**Date:** 2026-12-26  
**Status:** Accepted

---

## Context

Every route asks for a sign-in, and anyone who can reach the app can register. Only households, debts, projections, file imports and one brokerage sync also checked that what was asked for belonged to the person signed in, each with its own code. For members, accounts, incomes, expenses, scenarios, goals, milestones, real estate, decision records and YNAB category mappings, a second account could list another household's records by the household's id, and read, change or delete one by its id. Two test accounts against the real API confirmed it.

Some checks could also be walked around. Goals, real estate and decision records took the household's id from the address, and leaving it out matched any household. Several updates stored the request as it came, so a change could hand a record to another household. An import or a decision could name a record in someone else's household.

## Decision

- **`access/household-access.ts` is the one module that answers "is this in my household?"** It finds this person's household, finds the household of one of this person's records, and says whether a household holds a record that another record points at. Every service that stores household data asks it first, with the signed-in person's id.
- **Someone else's record is answered as if it did not exist: 404.** Imports and the brokerage sync used to say 403.
- **A request can only fill a record's own columns.** Its id, its household and its dates are the server's. Other names are left out, as debts already did. An income may still move between one person's own members.
- **`?householdId=` on goals, real estate and decision records is no longer read.** Callers may keep sending it.
- **A decision can only be linked to decisions of its own household**, because reading it returns the ones it is linked to.

## Consequences

- A new kind of record is added to the list in that module. A test fails when a table that belongs to a household is not on it.
- `household-access.spec.ts` starts the whole API on a temporary database with two people, and tries each route as the wrong one.
- Asking for the records of a household that does not exist is a 404, where most routes answered with an empty list.
- Not covered: database backups hold everyone's data, and anyone signed in can still make, restore or delete one.
