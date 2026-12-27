# ADR 0023: Long work steps aside, and the same question is worked out once

**Date:** 2026-12-24  
**Status:** Accepted. ADR 0031 replaces the pausing, and keeps 40 answers.

---

## Context

The API answers everything on one thread. The level income (ADR 0020) runs thousands of market trials, which takes many seconds on a home server. It paused between batches, but only for one turn of the event loop, and a short request needs several turns. A caller that saves a scenario makes about a dozen requests in a row, so a save that takes a moment on an idle server took much longer while a level income was being worked out.

After saving changes it had just tried, the caller then asked the same questions about the saved plan, and both were worked out again.

## Decision

- **The level income stops while any other request is being answered**, and until 150 ms have passed without one. One pause lasts at most 5 seconds, so steady traffic slows it but never stops it. Its batches are 10 trials.
- **The newest 12 market-trial and level-income answers stay in memory**, keyed by a hash of everything the answer depends on. The household is read and checked before the key is made, so nobody is handed an answer about a plan they cannot read.
- A question asked while its answer is still being worked out joins that work.

## Consequences

- Without a seed, market trials now give the same answer each time until the plan changes or the answer is dropped.
- A caller that goes away does not stop its level income. It finishes into memory, and the next caller to ask gets it.
- A restart forgets every answer.
