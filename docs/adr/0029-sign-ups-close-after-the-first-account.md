# ADR 0029: Sign-ups close after the first account

**Date:** 2026-12-26  
**Status:** Accepted

---

## Context

Anyone who could reach the app could create an account. Households are kept apart (ADR 0028), but some of what a signed-in account can do is not about one household: it can make, restore and delete backups of the whole database. On a household's own server, nobody needs an account they weren't given.

## Decision

- **The first account can always be created. After that, creating one is refused with 403.** A new installation works without a setting, and an existing one closes by itself when it updates.
- **`ALLOW_SIGN_UPS=true` opens it again**, for whoever runs the server to add a person. Any other value leaves it closed.
- **`GET /auth/sign-ups` says whether it is open**, without a sign-in. The sign-in page shows Register only when it is.
- The refusal comes before the check for an existing email, so it doesn't tell a stranger who has an account.

## Consequences

- Existing accounts, and programs that sign in with one, are not affected.
- Adding a person takes a change on the server and a restart.
- Every account can still restore or delete backups, so an account is given only to someone trusted with all of the data.
