# ADR-0004 — One map from account type to projection pool

**Date:** 2026-12-20  
**Status:** Accepted

---

## Context

The projection engine holds four pools of savings: RRSP-like, TFSA, non-registered and cash. Each page that built a projection kept its own list of which account types fed which pool (`type === 'RRSP' || type === 'RRIF'` and so on), in about eight places. The lists disagreed with each other and with the account form (`NON_REG`, `PENSION`) and the shared schema (`NON_REGISTERED`, `CORPORATE`). LIRA, LIF, RESP, pension and corporate balances dropped out of every projection without a word.

## Decision

`packages/shared/src/accounts/engine-buckets.ts` owns the account types and their pools:

| Type | Pool |
| --- | --- |
| RRSP, RRIF | RRSP |
| LIRA, LIF | RRSP (fully taxable on withdrawal; locked-in and LIF maximums not modelled) |
| PENSION | RRSP (defined contribution or commuted value; a defined benefit pension is an income source) |
| TFSA | TFSA |
| NON_REGISTERED, NON_REG | Non-registered |
| CASH | Cash |
| RESP | Left out: education savings |
| CORPORATE | Left out: corporate withdrawals are taxed as dividends or salary, not modelled |

`bucketAccounts()` returns each pool's balance, yearly contributions and balance-weighted return, plus the accounts it left out with the reason. Every projection builder uses it. The projections page lists what was left out. The accounts API refuses types not in the map; accounts written by brokerage sync with other types are reported as left out, not silently dropped.

## Consequences

- Plans now count LIRA, LIF and pension balances. Projections for households holding them change.
- A new account type is one entry in the map, and a test fails until it has a pool or a reason.
- The RRSP contribution sent to the engine is the total for the whole RRSP pool (RRSP plus pension contributions).
