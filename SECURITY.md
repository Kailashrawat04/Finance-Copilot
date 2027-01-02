# Security and connection boundaries

## Application

Use a dedicated database with encrypted storage, restricted network access, TLS certificate validation and tested backups. Keep migration privileges separate from runtime privileges. Rotate exposed secrets and avoid request-body logging in observability tools and reverse proxies. Never commit .env. In the browser only the Clerk publishable key is needed.

Clerk middleware checks the session and authorized origin. The API derives ownership from the signed-in identity. It rejects unknown body fields, checks both transfer accounts, uses foreign keys scoped by owner, and hides internal errors. User records are not persisted in browser storage by the app. Its local preference controls the display of amounts. Clerk manages authentication cookies. Sensitive data may still exist in screen captures, browser memory, downloads and database backups.

The account identifier field stores at most four digits. Free text filters reject some common credential patterns and long digit runs. They cannot detect every secret. Never enter full numbers, passwords, PINs, card codes or OTPs in any field. The optional AI integration receives only allowlisted generic terms for otherwise unrecognized intents. The model cannot query the database, set amounts or mutate records.

## Limits to review

- Test sign-in, session expiry, sign-out, cross-account switching and MFA using your Clerk tenant. Validate the exact frontend domain, allowed origins and security headers after configuring a proxy. Use a separate development tenant.
- Express uses in-memory limits per process. Configure a shared rate-limit store before scaling out. Review trusted proxy hops and IP handling for your deployment. Each request currently loads the user's ledger, so add database pagination and aggregates before high-volume use.
- Before production, review user deletion and retention, incident response, consent, auditing and backup policies. Test restoring a backup. The account archive and CSV feature do not replace backups.
- Keep dependencies updated, rerun the included tests and audit, and arrange a security review. A clean dependency scan only covers published advisories known to that scanner.

## Indian Account Aggregator readiness

The current provider registry is empty. All twenty banks are listed for manual entry only. The server exposes no live connect, disconnect, discovery, sync or import operations. There are no bank tokens in this build. Manual entries are the source of balances. Logos identify banks and never imply affiliation.

The provider interface covers consent initiation, verification, account discovery, incremental synchronization and disconnection. Before enabling an integration, complete the following work with a qualified partner.

1. Verify eligibility and onboarding for the intended financial information user, the technical provider, each bank, supported products and purpose. Start in a provider sandbox.
2. Bind a short-lived, single-use request state to the signed-in owner. Use the authorized provider's consent flow. Validate signed callbacks, scope, validity, consent status and revocations server-side. Block any expired or revoked fetch.
3. Use a managed secret vault with key rotation and separate service permissions. Store vault references indexed by tenant and connection. Never store access tokens in notes, browser storage or logs.
4. Add reviewed migrations for consent, sync cursor, provider account and external transaction identifiers. Replace the manual-only database check only when the provider implementation and tests are ready. Enforce unique owner, provider, account and transaction IDs. Reconcile pending-to-posted identifier changes atomically. Keep manual records separate from imported records.
5. Test retries, duplicate delivery, reconciliation, unavailable banks, disconnect, expiry, revocation and partial failures. Only display connected status after verified consent and a successful authorized result.

Useful references include the [Clerk Express SDK](https://clerk.com/docs/expressjs/reference/overview), [Sahamati FIU information](https://sahamati.org.in/financial-information-user-fiu/), [Sahamati on Account Aggregators](https://sahamati.org.in/what-is-account-aggregator/) and [Setu onboarding documentation](https://docs.setu.co/data/account-aggregator/licenses-and-go-live/go-live). These are research references. No partner is selected.

