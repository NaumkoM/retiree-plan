# ADR 0024: Savings that no longer fit the TFSA can repay a loan

**Date:** 2026-12-24  
**Status:** Accepted

---

## Context

TFSA contributions stop at the room (ADR 0019), and the money that does not fit is invested in the non-registered account. A household with an investment loan (ADR 0021) may prefer to pay the loan down once its registered accounts are full. The projection had no way to say so: a loan's yearly payment is fixed, while the money that is left over depends on the room, the markets and the year's pay.

## Decision

- A loan plan takes **`spareSavings`**: `invest` (default) or `repay-loan`. Like the other choices about a linked account, it needs a debt linked to the account it bought.
- With `repay-loan`, the TFSA money that finds no room in a working year goes onto the loan until it is gone, and is then invested as before.
- It is paid from what is left of the year's income, after spending and the other planned non-registered savings. A year that has less left repays less. Nothing is sold to do it.
- `loanRepaidFromSavings` reports it. It is not part of `debtPayments` or `surplusToNonReg`.

## Consequences

- Plans that don't choose it are unchanged.
- The payment is made at the end of the year, so interest falls from the next year.
- Repaying from pay does not change which share of the loan is deductible, because no part of the account is sold.
- Other surplus still goes where `investSurplus` says.
