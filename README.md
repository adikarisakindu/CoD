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

The shell and interactive controls have a browser regression suite that drives a headless Chrome through real pointer and keyboard events. With the production server running on port 3000 and demo mode enabled:

```powershell
npm run test:browser
```

It covers the desktop rail (232px/64px), the mobile drawer, tooltips, keyboard focus, role switching and every visible control at 1440, 1024 and 390 pixels in both themes. Screenshots and a JSON report are written to `tests/browser/artifacts/` (ignored by git).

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

## Implemented prototype flows

- Role-scoped dashboard views with merchant, finance, buyer, and admin workspaces.
- Order queue, delivery states, failed-attempt recovery, reattempt action, and case review.
- Evidence-labelled case workflow with separate AI triage suggestion and human decision.
- COD payout reconciliation table with matched, short, duplicate, and unmatched rows.
- Safe public store link and buyer checkout with exact item/address/amount confirmation.
- Responsive layout, installable PWA manifest, and mobile-friendly public checkout.

This prototype currently keeps demo state in a process-local store. Production persistence, real sessions/OTP, PostgreSQL migrations, object storage, worker leases, and external provider adapters remain the next implementation stages from the PRD.
