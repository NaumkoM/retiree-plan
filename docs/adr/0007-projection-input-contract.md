# 0007 One checked projection input contract

- Status: Accepted (2026-12-20)
- Related: architecture review 2026-12-20 candidate R6; ADR 0005 (household projection endpoint)

## Context

The engine's input type (`CashFlowInput`, 41 fields) lived only in the finance engine. `POST /projections/cash-flow` and `/monte-carlo` took `@Body() body: any` and passed it straight to the engine, so a missing or mistyped field came back as a projection full of NaN rather than an error. The OpenAPI spec described 12 of the 41 fields, and the debt shape was written in three places. Evergreen calls this API, so it had no documented contract to build against.

## Decision

1. `packages/shared/src/schemas/projection-input.ts` holds one zod schema for the engine input (`cashFlowInputSchema`, `monteCarloInputSchema`).
2. The engine keeps its documented `CashFlowInput` and `MonteCarloInput` interfaces, and `finance-engine/src/projection/input-contract.ts` fails the type check when they and the schema differ in any field, in either direction.
3. The API checks `/cash-flow` and `/monte-carlo` bodies against the schema (`checkProjectionInput`) and answers 400 with one line per problem. Fields the contract does not name are dropped. Null counts as "not set", as it already did in the engine, because plans come from a database where unset fields are null.
4. `packages/openapi/projection-input.schema.json` is generated from the schema (`npm run -w @retiree-plan/shared openapi`), `spec.yaml` points at it, and a test fails when the committed file is stale.

Bounds are wide on purpose: they catch wrong types, missing fields and impossible values (a negative balance, a province that does not exist), never a plan that is merely unusual.

## Consequences

- A new engine field is added in the schema and the interface together, or the build fails.
- A broken caller now gets a 400 that names the field instead of a NaN chart.
- Other projection endpoints (backtest, Guyton-Klinger, estate, readiness score, insights, historical scenarios) still take any body; they can adopt the contract the same way.
- Upstream cost: new files plus two changed controller methods; the engine's input shape is unchanged.
