# ADR 0021: A loan that bought an account is wound down with it

**Date:** 2026-12-24  
**Status:** Accepted

---

## Context

A household that borrows to invest (a Smith Manoeuvre, a margin loan) owes money because of one account. The engine treated the two as strangers. The loan stayed flat or was repaid from any savings, selling the account left all of the interest deductible, and the gain on a sale used the average cost of every non-registered account.

CRA ties the deduction to what the borrowed money is still used for ([Income Tax Folio S3-F6-C1](https://www.canada.ca/en/revenue-agency/services/tax/technical-information/income-tax/income-tax-folios-index/series-3-property-investments-savings-plans/series-3-property-investments-savings-plan-folio-6-interest/income-tax-folio-s3-f6-c1-interest-deductibility.html)). When part of the account is sold and spent, the same part of the loan stops earning a deduction unless it is repaid.

## Decision

- **`Liability.investmentAccountId`** links a debt to the non-registered account it bought. It is empty for every existing debt, whose results don't change.
- The engine follows a linked account's value, cost and payouts on their own (`LiabilityEntry.investment`, `projection/investment-loan.ts`), stepped in every market trial. Its value stays part of `nonRegBalance` in the input and in each year.
- **`loanPlans`**, in a scenario or one run's `changes`, says by debt id how it is paid down:
  - `payouts`: `reinvest` (default) or `repay-loan`. Payouts are taxed either way.
  - `whenSold`: `repay-share` (default) repays loan × share of the account sold; `keep-loan` repays nothing and that share of the interest stops being deductible.
  - `sell`: `with-savings` (default) or `last`, after every other account whatever the withdrawal order.
  - `payoffAge`: the loan is cleared by selling the account, and the gain is taxed that year. Null means never.
  - `annualPayment`: null means interest only.
- Selling to repay a loan never reaches the household, so it is not in `nonRegWithdrawal` or in income. `loanRepaidFromPayouts` and `loanRepaidFromSales` report it.
- **Level income can leave debt payments out** (`debtPayments: 'on-top'`). With them included, the plan that pays the most interest looks like it has the most income, so ways of paying a loan down can't be compared on it.

## Consequences

- Linking alone changes a plan: sales now repay the loan, and the gain follows the account's own cost.
- With `repay-share`, the most the account can give is its value less the loan. When it is worth less than the loan it gives nothing.
- The interest rate does not change with the markets, and lenders' margin calls are not modelled.
- Both the account and other non-registered savings earn the plan's non-registered return, and their income and gains are split between members by the same shares.
- New savings go to the non-registered money with no loan behind it, even if they are really added to the linked account.
- A payout that is partly return of capital is treated as income. The cost is not reduced.
- Alternative minimum tax on a large sale is not calculated, as before.
