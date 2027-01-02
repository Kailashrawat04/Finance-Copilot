# Finance Copilot

Track manually entered INR accounts, income, expenses, transfers, refunds and category budgets. This is a fresh pnpm workspace. No existing database or application was imported. [Bank identities and asset sources](BANKS.md) lists the 20 supported banks and which entries use initials.

## Try it locally in two commands

Use Node.js 24 and pnpm 11.25.0. Open a terminal in the directory containing this README. On Windows use PowerShell. If pnpm is missing, install it with `npm install --global pnpm@11.25.0`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL Vite prints. Pick a bank, enter a nickname and an opening balance, then try adding an expense. Add a second account to enable transfers. The development sandbox is single-user, unauthenticated and memory-only. Use test values, keep it on loopback and expect it to clear when the server restarts. Never expose Vite as a production server.

## Run the authenticated Express and PostgreSQL app

1. Install dependencies as above. Create a dedicated empty PostgreSQL database and a Clerk application. Enable the sign-in methods and multifactor authentication appropriate to your users. Allow the origin you plan to serve.
2. Copy `.env.example` to `.env`. On Windows, run `Copy-Item .env.example .env`. On macOS or Linux use `cp .env.example .env`.
3. Set the variables below. The default app origin for the built app is `http://localhost:3000`. For remote deployments use the exact HTTPS origin without a trailing slash. Keep all private keys on the server.
4. From the project root, run each command in order.

```sh
pnpm db:migrate
pnpm build:app
pnpm start
```

Visit [the local app](http://localhost:3000/accounts) using the same origin. Sign in and add your own data. The built app serves the API and client together. A change to the publishable key requires rebuilding.

| Setting | Value |
|---|---|
| DATABASE_URL | PostgreSQL URL for the new database. Require verified TLS for a remote host. |
| APP_ORIGIN | Exact trusted browser origin. A mismatch blocks writes. |
| HOST, PORT | Defaults are 127.0.0.1 and 3000. Use a trusted TLS proxy for public traffic. |
| CLERK_SECRET_KEY | Clerk server secret. Never prefix this value with VITE. |
| CLERK_PUBLISHABLE_KEY | Public key from the same Clerk app as the secret. |
| VITE_CLERK_PUBLISHABLE_KEY | Same public value as CLERK_PUBLISHABLE_KEY, used at build time. |
| ENABLE_AI_CLASSIFIER | Optional, defaults to false. The local assistant works without a model. |
| OPENAI_CHAT_URL, OPENAI_MODEL, OPENAI_API_KEY | Optional full HTTPS chat completions endpoint, model ID and server key. Used only with classification enabled. |

For hot reload with sign-in, set APP_ORIGIN to `http://localhost:5173` and run `pnpm dev:api` and `pnpm dev:app` in two terminals. Vite proxies /api to port 3000. The production API always requires Clerk. The sandbox plugin has no database connection.

## How balances work

- Accounts store integer paise. API money fields are signed decimal strings of paise. Transaction amounts and budget limits must be positive. INR input accepts up to two decimal places.
- Set the opening amount as of the start of the period you plan to record. Avoid adding entries already included in that balance. A manual correction replaces the current balance and keeps both the original opening amount and recorded transactions. It does not create income or expense. Manual corrections have no separate adjustment log.
- Use negative balances to represent debt. Credit card payments between your accounts can be recorded as transfers. Recording an entry never sends money.
- Pending entries do not change balances. Post once or void to retain the history. Voiding a posted entry reverses its balance effect. Restore any archived accounts involved before reversing an entry.
- Refunds reduce net spending. Transfers affect both account balances together and are excluded from cash flow. Monthly reports use the entered calendar date and Indian time. Negative net spending is possible if refunds exceed purchases.
- Archived balances are excluded from the total. Posted history remains in monthly totals. Accounts with any history on either side of a transfer cannot be deleted.
- The dashboard and budgets use the selected report month. The assistant handles balance, bank, account type, highest balance, manual status, monthly totals and up to ten latest transactions. It is a limited question-answer tool. Check its scope and month before relying on an answer.
- Transaction CSV export uses the currently selected filters and includes private amounts. It is not a full database backup. Amount hiding is a visual control.

## Code map

| Location | Purpose |
|---|---|
| artifacts/finance-copilot/src | React, Vite, Wouter, Tailwind, TanStack Query, responsive pages and dialogs |
| artifacts/finance-copilot/public/banks | Locally served bank SVGs |
| artifacts/api-server/src/app.ts | Express 5, Helmet, Clerk session checks, strict origin, body size and rate limits |
| artifacts/api-server/src/routes | Finance rules and assistant answers |
| artifacts/api-server/src/providers.ts | Consent and bank connection types. No configured provider. |
| artifacts/mockup-sandbox | Local development adapter |
| lib/finance/src | Directory, INR parsing, formatting and ledger reports |
| lib/db/src and lib/db/migrations | Drizzle schema, PostgreSQL adapter and versioned SQL |
| lib/api-spec/openapi.yaml | API definition, request/response shapes, bank IDs and connection states |
| lib/api-client-react and lib/api-zod | Orval hooks, fetch adapter and generated Zod validators |
| tests | Node tests, embedded PostgreSQL via PGlite and React DOM checks |

## Check changes

```sh
pnpm generate
pnpm typecheck
pnpm test
pnpm audit
```

Edit OpenAPI first and regenerate the clients. Do not edit generated files by hand. When adding banks, also update the directory and asset record. For a PostgreSQL schema change run `pnpm exec drizzle-kit generate --config=drizzle.config.ts`, review SQL and rehearse the migration on a backup before applying it. This initial schema creates finance_workspaces, finance_accounts, finance_transactions and finance_budgets. Composite foreign keys enforce account ownership. The application holds a per-owner row lock while applying a database transaction.

## Before using sensitive data

The code includes server-side authorization, request validation, same-origin write checks, no-store responses, request caps and rate limits. Review [security and connectivity](SECURITY.md) before deployment. Clerk with a real tenant, an external PostgreSQL instance, external model calls and live bank access were not tested. No independent security audit has been performed.

---

## Architecture (Engineering Update 2.1)

Finance Copilot tracks INR balances, budgets and statement imports. A paired journal records how money moves. The assistant answers questions from those records and has no write role.

### Full service profile and statement processing

![Full service profile and statement processing](docs/architecture-profile.svg)

The worker consumes jobs from BullMQ. The parser sees statement input without ledger credentials. The separate portable demo uses two in-memory profiles.

### Tools and responsibilities

| Layer | Responsibility |
|---|---|
| **Client** | React and Vite render the dashboard. TanStack Query manages server data. Orval generates a typed client and Zod schemas from OpenAPI. |
| **Service** | Express derives the owner from a verified session. Owners can post changes. Local viewers have selected read access. The demo uses fictional profiles. |
| **Ledger** | Drizzle and PostgreSQL lock one workspace per owner. A journal row pairs one debit with one credit for the same positive amount in integer paise. |
| **Assistant** | Local rules answer common questions. An optional model classifies a reduced query into an allowed intent. Ledger code calculates the amounts. |

### Where can a duplicate transfer enter?

If the server commits a transfer but the reply is lost, the client may repeat the request. The API compares the transaction UUID and request content with a stored receipt. An identical retry gets the prior result. Different content produces a conflict.

> **Source guide:** `Finance-Copilot-2.0.zip`, engineering update 2.1. See `lib/db/src/store.ts` and `artifacts/api-server/src/routes/ledger.ts`, `finance.ts` and `assistant.ts`.

---

## Workflow: Move INR 3,000 exactly once

Start with INR 20,000 in SBI and INR 5,000 in HDFC. Moving INR 3,000 to HDFC changes the two account balances while the combined total stays at INR 25,000.

![Move INR 3,000 exactly once](docs/workflow-sequence.svg)

### The arithmetic behind the dashboard

`POST /api/finance/transactions` carries `300,000` paise. SBI falls to INR 17,000 and HDFC rises to INR 8,000. The two bank changes sum to zero, so spending stays unchanged. A later INR 1,200 expense and INR 200 refund would reduce the total to INR 24,000.

### Acceptance checks

| Check | Expected behavior |
|---|---|
| **Same request** | Submit the same transaction twice. Inspect both balances and confirm that the activity list contains a single transfer. |
| **Changed request** | Keep the UUID and change the amount. Expect HTTP 409. Both accounts must retain the balances from the first request. |
| **Import replay** | Confirm a statement preview and import it again. Matching references should add no rows. A changed amount under an old reference needs review. |

> **Next engineering step:** Keep the demo on fictional data. To test the full stack, submit simultaneous writes for one owner and measure lock wait time. Verify that every committed balance reconciles to its journal.

---

## Data and verification

A workspace belongs to one owner. Account and transaction keys include that owner. A receipt binds a request to its saved result.

### What the system must preserve

Store both journal legs in one row with one amount. Write the balances, receipt and event in the same transaction.

### Local demonstration

Use Node.js 24 in `Finance-Copilot-2.0`. Open `http://127.0.0.1:4173/app` after starting the demo. Load the example, transfer INR 3,000 from SBI to HDFC and choose **Retry transfer**. Use fictional data.

```sh
node demo/server.mjs
```

### Two runtime modes

The portable demo stores fictional data in memory and resets on restart. The full service uses PostgreSQL receipts, a worker and a queue. A successful demo retry covers only the in-memory path.

### Evidence and remaining checks

| Status | Scope |
|---|---|
| **Reviewed** | The in-memory API produced one transfer after two identical submissions. A changed amount returned 409. Verified SBI at INR 17,000 and HDFC at INR 8,000. |
| **To verify** | Exercise concurrent PostgreSQL writes, statement scanning and queue recovery in the full service profile. |

> **Review date:** 29 December 2026. The checks above describe the stated project version and test environment. They do not establish production readiness.
