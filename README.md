# COD Master

COD Master is a runnable academic prototype for evidence-led COD order operations, delivery recovery, and payout reconciliation.

## Run locally

Requirements: Node.js 20.9+ and npm.

```powershell
npm install
npm run db:seed
npm run typecheck
npm test
npm run build
npm run start -- -p 3000
```

The shell, role workspaces and commerce flows have permanent browser regression suites that drive a headless Chrome through real pointer and keyboard events. `npm run test:browser` resets the demo dataset with `db:seed` first, so every run starts from the same seeded baseline, then executes the sidebar suite and the commerce suite against the production server on port 3000:

```powershell
npm run test:browser
```

`db:cleanup-test` removes only rows written by automated runs (`is_test = true`), such as the API integration fixtures, and never touches operator-entered demo data. Screenshots and a JSON report are written to `tests/browser/artifacts/` (ignored by git).

Before starting the app, set the local-only `DATABASE_URL` in `.env.local` using the dedicated `cod_master_app` PostgreSQL user. Never commit that file or place its password in `.env.example`.

Open:

- Dashboard: http://localhost:3000/
- Public checkout demo: http://localhost:3000/buy/demo
- Database read-only check: http://localhost:3000/api/db-check

The dashboard role switcher previews merchant, finance, buyer, and platform-admin views. The local demo uses synthetic data only. The checkout OTP is intentionally simulated with `123456`; no real message is sent.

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
