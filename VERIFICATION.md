# Verification record

The standalone package was installed with a frozen lockfile on Node.js 24 and pnpm 11.25.0. TypeScript passed. The test suite passed all 16 tests. The production client and Node server built successfully using a synthetic publishable key for compilation. The dependency audit returned no known vulnerabilities at the time of the check.

## Checks performed

- React bank selection and filtering, empty search and logo fallback
- Directory identifiers, Indian currency, strict paise input and masking
- Missing Clerk session rejected by Express before database access
- Account lifecycle, optimistic edits and history-safe deletion
- Ownership, cross-user transfers, database constraints, posting, voids, retry handling and transaction rollback
- Monthly spending after refunds, category budgets, provider-unavailable behavior and assistant scoping
- Assistant intent classification receives only generic terms
- Local browser check of an SBI account and an expense in the isolated sandbox
- Visual checks at desktop, 780 px and 390 px

## Scope

Database tests use PostgreSQL compiled to WebAssembly via PGlite and the included Drizzle migrations. Real Clerk sign-in, production PostgreSQL networking, real external AI calls and consent-based bank integration require separate configuration and validation. No live bank transactions occurred. These results do not constitute a penetration test or a compliance certification.
