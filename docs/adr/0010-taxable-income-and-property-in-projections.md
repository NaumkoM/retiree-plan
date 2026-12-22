# ADR-0010 — Yearly income from taxable accounts, and property, in projections

**Date:** 2026-12-22  
**Status:** Accepted

---

## Context

Interest and dividends in a non-registered account are taxed every year, but the projection taxed only gains on a sale, unless someone worked out a `nonRegTaxDragRate`. The household's property was stored and shown on its own page, and no projection used it, not even a planned sale.

## Decision

- **`nonRegIncomeYield`** is the share of the non-registered balance paid out each year. It is taxed in full in the owners' hands that year, counts toward the OAS clawback, and is reinvested at cost, so it is not taxed again as a gain. A scenario can carry it in its parameters. `nonRegTaxDragRate` stays for plans that use it.
- **`properties`** come from the household's records. Their value is reported as `propertyValue`, outside `totalNetWorth`: a home can't pay for groceries, and counting it would hide a plan that runs short. On `sellAtAge` (the primary member's age) the net proceeds go into the non-registered account; half the gain is taxed unless it is the primary residence.

## Consequences

- Eligible Canadian dividends are taxed too heavily, since the dividend tax credit is not modelled. A lower yield makes up for it.
- To model a smaller home, set the net proceeds to the part that is left after buying it. The new home's value is then not shown.
- A property with no purchase price is sold with no taxable gain. Rent still has to be entered as a Rental income.
