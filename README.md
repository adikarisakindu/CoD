# COD Master

COD Master is a runnable academic prototype for evidence-led COD order operations, delivery recovery, and payout reconciliation.

## Current status

The ten-phase functional-completeness mandate is implemented and verified: catalogue and checkout links, the full fulfilment state machine, inventory, buyer flows, two-party complaints, double-blind reviews, payout reconciliation, and the admin workspace. Architecture, schema, API surface, known limitations and future priorities are documented in [PROJECT_HANDOVER.md](PROJECT_HANDOVER.md).

## Requirements

- Node.js 20.9 or newer (verified on Node 24)
- npm (the lockfile is committed)
- PostgreSQL 17 running locally
- Google Chrome, only for the browser suites (set `CHROME_PATH` if it is not in a standard location)

## Setup

```powershell
npm install
# create .env.local with DATABASE_URL (and SESSION_SECRET for production mode)
npm run db:seed      # DESTRUCTIVE: drops and rebuilds the demo schema, then seeds it
npm run typecheck
npm test
npm run build
npm run start -- -p 3000
```

Open:

- Dashboard: http://localhost:3000/
- Public checkout demo: http://localhost:3000/buy/demo
- Database check (admin session required): http://localhost:3000/api/db-check

The dashboard role switcher previews merchant, finance, buyer, and platform-admin views. All local data is synthetic. The checkout verification code is simulated (`DEMO_OTP`, default `123456`); no message is sent.

## Environment variables

Set these in `.env.local`, which is git-ignored. Never commit that file and never place real values in `.env.example`.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | none | PostgreSQL connection string used by the app, seed, migrations and tests. |
| `SESSION_SECRET` | In production | development fallback | HMAC key for the session cookie; must be 32+ characters in production. |
| `DEMO_MODE` | No | `true` outside production, `false` in production | Enables demo identity switching and test-row creation. |
| `NEXT_PUBLIC_DEMO_MODE` | No | mirrors `DEMO_MODE` | Client-visible demo flag. |
| `DEMO_OTP` | No | `123456` | Simulated checkout verification code. |
| `NEXT_PUBLIC_APP_NAME` | No | `COD Master` | Branding placeholder, not currently read by runtime code. |

Test-only variables: `INTEGRATION=1` enables the live API suite, `API_BASE_URL` overrides its target (default `http://localhost:3000`), and `CHROME_PATH` points the browser harness at Chrome. Rotating `SESSION_SECRET` invalidates existing session cookies.

## Restart the application

```powershell
# find and stop the process serving port 3000
Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object OwningProcess
Stop-Process -Id <pid>

# production mode
npm run build
npm run start -- -p 3000

# or development mode
npm run dev
```

## Restart the database

The demo uses the Windows service `postgresql-x64-17` (database `cod_master_local`, user `cod_master_app`).

```powershell
Get-Service postgresql-x64-17
Restart-Service postgresql-x64-17   # requires an elevated shell
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U cod_master_app -d cod_master_local -c "select 1"
```

`psql` is not on `PATH` on this machine; use the absolute path above. The password is only in `.env.local`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js development server. |
| `npm run build` | Production build. |
| `npm run start -- -p 3000` | Serve the production build. |
| `npm run typecheck` | TypeScript strict check. |
| `npm test` | Unit tests (the live API suite is skipped unless `INTEGRATION=1`). |
| `npm run test:integration` | Live API suite; needs a running server and `INTEGRATION=1`. |
| `npm run test:browser` | Reseeds the demo database, then runs both browser suites against port 3000. |
| `npm run db:migrate` | Non-destructive migration runner. |
| `npm run db:seed` | Destructive demo reset: drops and rebuilds the schema, then seeds. |
| `npm run db:cleanup-test` | Deletes only `is_test` rows written by automated runs. |

Browser suites write screenshots and a JSON report to `tests/browser/artifacts/` (git-ignored). `db:cleanup-test` never touches operator-entered demo data.

## Operational notes

- `npm run lint` does not work: Next.js 16 removed `next lint` and no ESLint configuration is installed. Use `npm run typecheck`.
- `db:seed` also drops the `schema_migrations` ledger. A later `db:migrate` re-baselines migrations 001-004, re-runs 005 (idempotent) and runs 006, which raises any product with zero stock and zero reservations to 100 units. See [PROJECT_HANDOVER.md](PROJECT_HANDOVER.md) for details.

## Demo accounts

The first screen is a local demo sign-in selector. Choose an account; no password or external provider is used.

| Account | Role | What to test |
| --- | --- | --- |
| Kavindu Senanayake | Merchant owner | Orders, delivery recovery, catalogue and links |
| Madhavi Perera | Finance staff | Payout reconciliation and finance projections |
| Nadeesha Perera | Buyer | Order timeline, delivery response and saved address boundary |
| Asha Mahendran | Platform admin | Case review, AI topic suggestions and human decisions |

Use the account menu in the top-right to switch identities or sign out. The selected demo identity is stored only in browser local storage.

## Implemented flows

- Role-scoped workspaces for merchant, finance, buyer and platform admin.
- Product catalogue with create, edit, archive and restore, plus reusable and single-use checkout links with server-validated pricing, expiry and usage limits.
- Full COD fulfilment state machine: confirmed, approved, packing, ready for dispatch, dispatched, in transit, out for delivery, delivered, plus rejection, cancellation, failed attempt, redelivery, returns and disputes. Dispatch records courier, waybill, date and charges as clearly labelled manual updates.
- Inventory reservation, consumption, release and return rules with optimistic locking and `version` columns to prevent overselling.
- Buyer order tracking, cancellation and redelivery requests, complaints with evidence, and double-blind verified reviews.
- Two-party complaints with evidence, replies, administrator decisions and appeals; a review moderation queue with reports and appeals.
- Courier statement import, derived matching (matched, short paid, overpaid, duplicate, unmatched), written exception dispositions, verified-cash totals and CSV export in integer minor units.
- PostgreSQL persistence with additive migrations (`db/migrations`, applied by `db:migrate` and `schema_migrations`).

## Known limits

- Courier updates are manual, labelled records; no live courier API is integrated, and the app never fabricates tracking scans.
- The checkout OTP (`123456`), demo sign-in and notifications are simulated locally.
- Evidence files are stored in the database for the prototype; object storage and retention policies are not implemented.
- Money is handled in integer minor units everywhere; no payment gateway or real bank settlement file is connected.
