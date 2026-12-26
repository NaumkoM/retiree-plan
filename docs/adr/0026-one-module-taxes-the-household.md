# ADR 0026: One module taxes the household for a year

**Date:** 2026-12-26  
**Status:** Accepted

---

## Context

The yearly step taxed a household in three ways: members with their own ages, members without, and no members at all. A fourth calculation estimated the tax first. ADR 0006 gave them one list of income, but each still chose its own people, province and credits. ADR 0006 said the household's tax follows a planned move; that was true only with no members. Every stored household has members, and for them a move changed nothing but the final tax bill.

## Decision

- **`projection/household-tax.ts` works out a year's income tax.** It is given the taxpayers (age, province, credits, pension, OAS) and the year's income lines, and answers a first estimate or the settled year.
- **There is one path: tax each person.** A plan without members is one person with all of the income. Members without ages share the household's age; the first of them receives CPP and OAS, and the clawback is on that person's own income. Pension income is split only between adults with ages, as before.
- **`provinceAt` says where someone lives.** A planned move takes everyone in the household. Before the first move, each person's own province applies. The final tax bill and the tax on moving savings into a TFSA ask it too.
- **Pay given as one household amount** is taxed as the adults', in equal parts. The settled year left it untaxed for members with ages. Stored plans record pay by person, so none are affected.

## Consequences

- A plan with a planned move and members pays the new province's tax from that age. Every other stored plan gives the same figures as before.
- The estimate and the settled year differ only by OAS clawback and pension splitting.
- Tax that differs by province but is not income tax, and the rate used for tax on investment growth, still ignore a move.
