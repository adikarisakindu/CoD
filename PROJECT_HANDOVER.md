# COD-Master — Project Handover

Prepared: 27 November 2026
Repository: `https://github.com/adikarisakindu/CoD.git`
Branch: `main` at commit `2f840c5` (`implement end-to-end COD fulfillment and merchant management`, pushed to `origin/main`)

This document lets another engineer or coding agent resume the project without re-discovering what exists, re-running finished audits, or accidentally destroying the demo dataset.

---

## 1. Status at handover

The ten-phase functional-completeness mandate is implemented. The code is committed, pushed, and verified on the current machine.

| Gate | Command | Result |
| --- | --- | --- |
| Type check | `npm run typecheck` | Pass, no diagnostics |
| Unit tests | `npm test` | 81 tests: 80 pass, 1 skipped (the live API suite, skipped without `INTEGRATION=1`), 0 fail |
| Production build | `npm run build` | Compiled successfully; all 26 API routes and `/buy/[token]` built |
| Live API suite | `INTEGRATION=1 npm run test:integration` | 12/12 pass against `http://localhost:3000` |
| Browser suites (last full run) | `npm run test:browser` | Sidebar 89/89, commerce 27/27, run twice consecutively |
| Server health | `http://localhost:3000` | Serving; protected APIs return 401 without a session |

Database snapshot at handover (database `cod_master_local`): 22 application tables, 24 orders, 13 products, 15 checkout links, 18 reviews, 11 complaint cases, 9 payouts, 164 notifications. Some rows carry `is_test = true` and come from verification runs; they are excluded from operator views.

Working tree was clean at audit time. The only new files produced by this handover are `PROJECT_HANDOVER.md` and README edits.

## 2. How to resume

1. Read `AGENTS.md`. It warns that this is Next.js **16.4.6**, not the Next.js most training data describes. Read the relevant guide under `node_modules/next/dist/docs/` before changing framework code.
2. Read `README.md` for setup, environment variables and restart commands.
3. Confirm the app: `npm run start -- -p 3000` (build first) or `npm run dev`.
4. Confirm the data: `INTEGRATION=1 npm run test:integration` (PowerShell: set `$env:INTEGRATION="1"` first).
5. Read sections 4–8 below before touching fulfilment, complaints, reviews or finance. The rules are enforced server-side and duplicated as pure functions; changing one side only will cause drift.

Do **not** redo the completed audit, re-design the schema, or replace the fulfilment model. The remaining work is integration and hardening, listed in section 11.

## 3. Architecture

### Stack

- Next.js 16.4.6 (App Router), React 19.3, TypeScript 5.7 strict, `@/*` path alias.
- PostgreSQL 17 via `pg` (`Pool`, max 5 connections).
- No ORM, no client state library, no CSS framework. Styles are hand-written in `app/globals.css` with design tokens.
- `lucide-react` for icons only.

### Runtime shape

```
Browser
  ├─ /                      app/page.tsx → <AppShell /> (client workspace)
  ├─ /buy/[token]           server page → <CheckoutClient /> (public checkout)
  └─ fetch → /api/*         route handlers → lib/* pure rules + pg queries
                                   ↓
                          PostgreSQL 17 (cod_master_local)
```

`components/AppShell.tsx` owns the signed-in shell, role navigation, notifications panel, theme toggle, desktop rail and mobile drawer. Views are separate components (`Overview`, `OrdersView`, `CatalogView`, `FinanceView`, `BuyerView`, `ComplaintsView` + `ComplaintDetailPanel`, `ReviewsView`) and are selected by role.

### Directory map

| Path | Responsibility |
| --- | --- |
| `app/api/*` | 26 route handlers (section 6). |
| `app/buy/[token]` | Public checkout page; server-loads the token and renders the client form. |
| `components/` | Workspace shell and role views. `OrderActionDialog` collects reason/shipment evidence; `OrderEvents` renders the immutable timeline. |
| `lib/fulfillment.ts` | Pure 14-state machine: states, actions, roles, required evidence, inventory effects. |
| `lib/domain.ts` | Shared domain types, payload validation, totals, checkout-link rules. |
| `lib/catalog.ts`, `lib/finance.ts`, `lib/reconciliation.ts`, `lib/stores.ts` | Catalogue/link queries, payout derivation, statement matching, store scoping. |
| `lib/complaints.ts`, `lib/reviews.ts`, `lib/triage.ts`, `lib/trust.ts` | Complaint and review rules, AI-style topic classification, trust scoring. |
| `lib/complaintData.ts`, `lib/reviewData.ts`, `lib/trustData.ts`, `lib/metrics.ts` | Read models for the workspace views. |
| `lib/auth.ts` | HMAC-signed session cookie, role guards, demo-mode gate. |
| `lib/testMode.ts` | Test-request detection and `is_test` filtering helpers. |
| `lib/notify.ts` | In-app notification inserts. |
| `lib/db.ts` | Singleton `pg` pool from `DATABASE_URL`. |
| `db/migrations/*.sql` | Additive schema history, 001–006. |
| `db/migrate.ts` | Non-destructive migration runner with `schema_migrations` ledger. |
| `db/seed.ts` | Destructive demo reset and seed. |
| `db/cleanup-test-data.ts` | Removes only `is_test` rows and returns reservations. |
| `tests/*.test.ts` | Unit tests (13 files) plus the live API suite. |
| `tests/browser/` | Raw CDP browser harness and two permanent E2E suites. |

### Authentication and authorization

- Sign-in is a local demo selector (`POST /api/auth/session`); no password or identity provider.
- The session cookie `cod_session` is HMAC-SHA256 signed, `httpOnly`, `SameSite=Lax`, 7-day TTL, `Secure` in production. The payload carries only `userId` and `role`; store scope is resolved server-side from `store_members`.
- Roles: `merchant`, `finance`, `buyer`, `admin`. `requireSession([...roles])` guards every protected handler.
- Merchant/finance identities are bound to a store through `store_members` (roles `owner`/`staff`). Reads and writes are store-scoped server-side, never by trusting the UI.
- Buyers are scoped by `orders.buyer_id` derived from the session, not from request parameters.
- `DEMO_MODE` enables identity switching and test-row creation. It defaults to on outside production; production must opt in explicitly and must set `SESSION_SECRET` (32+ characters) or session creation throws.
- Test isolation: `POST /api/test-mode` sets a `cod_test` cookie (demo mode only). While present, checkout orders are written with `is_test = true` and hidden from operator views. The integration suite enables test mode the same way; `isTestRequest` also accepts an `x-test-run` header.

### Conventions

- Money is **integer minor units** (`bigint` in PostgreSQL) everywhere. Currency is LKR. No floating point.
- Time is `timestamptz`; event tables are append-only.
- Optimistic locking uses an integer `version` column on `orders` and `cases`; stale writes return 409.
- Next.js 16 route handlers receive `params` as a Promise; always `await params`.
- `next-env.d.ts` is generated, and `AGENTS.md` contains a block that `next dev` re-adds automatically. Do not "clean up" either file.

## 4. Domain rules

### Fulfilment state machine (`lib/fulfillment.ts`)

14 states: `CONFIRMED`, `APPROVED`, `PACKING`, `READY_FOR_DISPATCH`, `DISPATCHED`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`, `DELIVERED`, `ATTEMPT_FAILED`, `RETURN_REQUESTED`, `RETURN_IN_TRANSIT`, `RETURNED`, `CANCELLED`, `REJECTED`.

| Action | From | To | Roles | Evidence required |
| --- | --- | --- | --- | --- |
| `approve` | CONFIRMED | APPROVED | merchant | — |
| `reject` | CONFIRMED | REJECTED | merchant | reason |
| `cancel` | CONFIRMED, APPROVED, PACKING, READY_FOR_DISPATCH | CANCELLED | merchant, buyer | reason |
| `start_packing` | APPROVED | PACKING | merchant | — |
| `mark_ready` | PACKING | READY_FOR_DISPATCH | merchant | — |
| `dispatch` | READY_FOR_DISPATCH | DISPATCHED | merchant | courier, waybill, date, courier charge |
| `mark_in_transit` | DISPATCHED | IN_TRANSIT | merchant | — |
| `mark_out_for_delivery` | IN_TRANSIT | OUT_FOR_DELIVERY | merchant | — |
| `mark_delivered` | DISPATCHED, IN_TRANSIT, OUT_FOR_DELIVERY | DELIVERED | merchant | — |
| `mark_attempt_failed` | DISPATCHED, IN_TRANSIT, OUT_FOR_DELIVERY | ATTEMPT_FAILED | merchant | reason |
| `request_redelivery` | ATTEMPT_FAILED | READY_FOR_DISPATCH | buyer, merchant | — |
| `reattempt` | ATTEMPT_FAILED | DISPATCHED | merchant | courier, waybill, date, charge |
| `request_return` | DELIVERED | RETURN_REQUESTED | buyer, merchant | reason |
| `start_return` | RETURN_REQUESTED | RETURN_IN_TRANSIT | merchant | — |
| `confirm_return` | RETURN_IN_TRANSIT | RETURNED | merchant | — |

Every transition is validated on the server (state, role, store scope, optimistic `version`), writes an `order_events` row with `from_state`/`to_state`/actor/reason/metadata, and updates the timestamp columns. The UI only renders actions returned by the same pure rules, so a button cannot exist without a valid transition.

Courier movement is **manual and labelled**. No courier API is integrated and no tracking scan is fabricated.

### Inventory policy

- Reserve at order confirmation (`inventory_state = RESERVED`).
- Consume at `dispatch` (`CONSUMED`).
- Release on `cancel`/`reject` before dispatch.
- Restore on `RETURNED`.
- `effectApplies` guards legacy rows that predate inventory tracking. Stock and reservation updates use conditional SQL to prevent overselling; concurrent approvals were tested (exactly one 200, one 409).

### Checkout links

- Tokens are 144-bit base64url, 24 characters (`^[A-Za-z0-9_-]{20,32}$`), unique in `checkout_links.token`.
- Link pricing, quantity, delivery fee, expiry, active flag, `max_uses` and `used_count` are validated server-side; the client never sets the price.
- `single_use = true` or a `customer_label` locks quantity to 1 (personalised social/messaging links).
- Usage is claimed atomically; expired links return 410 and render "This checkout link has expired"; inactive or exhausted links are refused.
- Each order stores `checkout_link_id`, and per-link confirmed counts are derived from non-test orders.

### Complaints

- Table `cases` (display reference `CASE-nnn`), plus `complaint_messages`, `complaint_evidence`, `complaint_events`, `complaint_appeals`.
- States: `OPEN`, `IN_REVIEW`, `APPEALED`, `RESOLVED`, `WITHDRAWN`.
- One active complaint per side per order (OPEN/IN_REVIEW/APPEALED); refiling returns 409.
- Buyer and seller can both file, reply, upload evidence and appeal. Only admins resolve, and a written resolution plus responsibility (`BUYER_RELATED`, `SELLER_RELATED`, `COURIER_RELATED`, `SHARED`, `UNRESOLVED`) is recorded.
- Evidence is stored as `bytea` with SHA-256, content type and size; a download route serves it to authorised parties.
- `lib/triage.ts` produces a bounded topic/confidence suggestion from the report text. It is advisory; a human decides. No automated decision is written back as a resolution.

### Reviews

- Directions: `BUYER_TO_SELLER` and `SELLER_TO_BUYER`; 1–5 rating plus category scores (buyer: item accuracy, communication, delivery care, value; seller: communication, address clarity, availability, payment readiness).
- Eligibility requires a delivered order and no existing review in that direction.
- Double-blind: a review stays `PENDING` with `release_at = created + 14 days` until the other side submits or the window passes (`releaseDueReviews`). Only `PUBLISHED` reviews reach the storefront and trust metrics.
- Reports and appeals are stored in `review_reports` and `review_appeals`; admins moderate via `/api/reviews/[id]/moderate` (hide/restore). Every action writes `review_events`.
- Buyer feedback is private to the counterparty and platform; public storefront output is store-scoped and aggregate.

### Finance and reconciliation

- `payouts` represents imported courier statement lines: waybill, payout reference, gross, deduction, net, expected, status.
- Import accepts CSV with header aliases and integer minor units. Status is **derived**, not trusted from the file: `MATCHED`, `SHORT`, `OVERPAID`, `UNMATCHED`, `DUPLICATE`.
- Unresolved exceptions are excluded from verified settled cash. `verifiedSettledMinor` counts only MATCHED lines plus explicitly resolved exceptions.
- Resolving an exception requires a written disposition (`resolution_note`), actor and timestamp; `payout_events` records the audit trail.
- CSV export is available from the finance view.

### Notifications

In-app only. `lib/notify.ts` inserts rows for domain events (order transitions, complaints, reviews, payouts); the shell loads `GET /api/notifications` with the workspace, refreshes after actions, and can mark them read. There is no background polling, email or SMS delivery.

## 5. Database

### Connection

- Server: PostgreSQL 17, Windows service `postgresql-x64-17`, host `localhost:5432`.
- Database `cod_master_local`, application user `cod_master_app`. The password lives only in `.env.local`.
- `psql` is **not on PATH**; use `C:\Program Files\PostgreSQL\17\bin\psql.exe`.

### Migrations

| File | Contents |
| --- | --- |
| `001_order_foundation.sql` | Stores, users, orders, order lines and address snapshots; `orders.version`. |
| `002_domain_completion.sql` | Products, checkout links, cases and payouts; courier/waybill on orders; `cases.version`. |
| `003_audit_hardening.sql` | Identity binding (`users.external_ref`), idempotent order creation (`order_requests`), lookup indexes and test-data isolation. |
| `004_complaints_reviews.sql` | Complaint messages/evidence/events/appeals, reviews, review reports/appeals/events, notifications. |
| `005_fulfillment_catalog_finance.sql` | `store_members`, `order_events`, `payout_events`; SKU/image/stock/reservation/archive, link quantity/usage/customer label, order payment/reconciliation/dispute/inventory dimensions, payout resolution fields, indexes. Written to be idempotent (`ADD COLUMN IF NOT EXISTS`, drop-then-add constraints). |
| `006_legacy_stock_backfill.sql` | One-time upgrade backfill: sets `stock_quantity = 100` for rows with zero stock and zero reservations. |

`db/migrate.ts` creates `schema_migrations(name, applied_at)`, baselines 001–004 when the legacy tables already exist without a ledger, then runs pending files in a transaction.

**Known migration caveat:** `db/seed.ts` drops `schema_migrations` along with the schema and does not recreate it. Running `db:migrate` after a seed therefore re-baselines 001–004, re-runs 005 (harmless, idempotent) and runs **006**, which will raise genuinely out-of-stock products (stock 0, reserved 0) to 100. Do not run `db:migrate` on a seeded demo database if you rely on zero-stock products.

### Table catalog

| Group | Tables and purpose |
| --- | --- |
| Identity | `users` (demo identity, phone, external ref), `stores` (name, slug), `store_members` (store ↔ user ref, owner/staff). |
| Catalogue | `products` (price, SKU, stock/reserved, image URL, archive timestamp), `checkout_links` (token, price/fee, quantity, max/used count, single-use, customer label, expiry, active). |
| Orders | `orders` (state, totals, fulfillment/payment/reconciliation/dispute/inventory dimensions, courier/waybill, timestamps, version), `order_lines` (name, qty, unit price, line total, product/SKU snapshot), `order_address_snapshots` (immutable delivery address), `order_events` (append-only timeline), `order_requests` (idempotency key → stored response). |
| Complaints | `cases` (reference, order, reporter role/ref, category, severity, responsibility, resolution, state, version), `complaint_messages`, `complaint_evidence` (bytea + sha256), `complaint_events`, `complaint_appeals`. |
| Reviews | `reviews` (direction, reviewer, rating, category JSON, body, state, release/publish timestamps), `review_events`, `review_reports`, `review_appeals`. |
| Finance | `payouts` (waybill, payout ref, gross/deduction/net/expected, derived status, resolution fields, import batch), `payout_events`. |
| Platform | `notifications` (recipient, role, target view/id, read timestamp), `schema_migrations` (only after `db:migrate`). |
| Sequences | `order_ref_seq`, `case_ref_seq` for human-readable references. |

`is_test` is present on the tables that can hold automated-run rows (`users`, `products`, `checkout_links`, `orders`, `order_events`, `cases`, `reviews`, `review_events`, `review_reports`, `review_appeals`, `payouts`, `payout_events`, `notifications`). Child rows inherit isolation through their parent; operator queries filter on the parent flag. Do not delete `is_test = false` rows during routine verification.

### Data preservation

- `db:seed` is destructive and is only for the demo database.
- `db:cleanup-test` is the safe cleanup: it deletes `is_test` rows and returns their reservations.
- `db:migrate` is additive and must be used for schema changes on any database with real records.
- This handover did not reset or delete any records.

## 6. API endpoints

All handlers return JSON. Protected routes require the `cod_session` cookie; role lists are the roles accepted by `requireSession`.

| Method(s) | Path | Roles | Purpose |
| --- | --- | --- | --- |
| GET, POST, DELETE | `/api/auth/session` | public | Read, create, clear demo session. |
| GET | `/api/checkout/[token]` | public | Resolve a checkout token, product snapshot, pricing and availability. |
| GET | `/api/catalog` | merchant | Store catalogue including archived items. |
| GET, POST | `/api/products` | merchant | List and create products. |
| PATCH | `/api/products/[id]` | merchant | Edit, archive, restore. |
| POST | `/api/checkout-links` | merchant | Create reusable/single-use/personalised link. |
| PATCH | `/api/checkout-links/[id]` | merchant | Activate/deactivate and update link settings. |
| GET | `/api/orders` | merchant, finance, buyer, admin | Role-scoped order list (buyers see their own; test sessions see their run rows). |
| POST | `/api/orders` | public | Checkout order creation from a token, with OTP and idempotency key. |
| PATCH | `/api/orders` | merchant, buyer | Fulfilment action (validated by the state machine), including buyer cancel/redelivery/return requests. |
| GET, POST | `/api/complaints` | buyer, merchant, admin (GET); buyer, merchant (POST) | List cases; file a complaint. |
| GET | `/api/complaints/[id]` | buyer, merchant, admin | Case detail, messages, evidence metadata, events. |
| POST, PATCH | `/api/complaints/[id]/appeal` | buyer, merchant (POST); admin (PATCH) | File an appeal; decide it. |
| POST | `/api/complaints/[id]/messages` | buyer, merchant, admin | Reply in the thread. |
| POST | `/api/complaints/[id]/evidence` | buyer, merchant, admin | Upload evidence (multipart). |
| GET | `/api/complaints/[id]/evidence/[evidenceId]` | buyer, merchant, admin | Download authorised evidence. |
| POST | `/api/complaints/[id]/resolve` | admin | Resolution, responsibility and written summary. |
| POST | `/api/complaints/[id]/withdraw` | buyer, merchant | Withdraw own active complaint. |
| GET, PATCH | `/api/cases` | merchant, admin | Admin/merchant case queue and triage decisions. |
| GET, POST | `/api/reviews` | buyer, merchant, admin (GET); buyer, merchant (POST) | Eligibility/list and submit review. |
| POST | `/api/reviews/[id]/report` | buyer, merchant | Report a review. |
| POST | `/api/reviews/[id]/appeal` | buyer, merchant | Appeal a moderation outcome. |
| PATCH | `/api/reviews/[id]/moderate` | admin | Hide/restore, resolve report/appeal. |
| GET, POST, PATCH | `/api/payouts` | merchant, finance | Statement list, CSV import, exception disposition. |
| GET | `/api/trust` | merchant, admin | Trust and reliability aggregates. |
| GET, PATCH | `/api/notifications` | all roles | List and mark read. |
| POST, GET | `/api/test-mode` | demo mode only | Enable/read test-row isolation for a browser profile. |
| GET | `/api/db-check` | admin | Read-only database connectivity check. |

Error conventions: 400 invalid payload, 401 missing/invalid session, 403 role or scope violation, 404 unknown resource, 409 conflict/duplicate/stale version, 410 expired checkout link. Order responses carry the current `version` for optimistic updates.

## 7. Frontend surfaces

- Merchant: Overview, Orders, Complaints, Reviews, Catalog, Finance.
- Finance: Overview, Reconciliation, Delivered orders.
- Buyer: Account, Orders, Complaints, Reviews; plus the public `/buy/[token]` checkout.
- Admin: Operations, Review queue, Moderation.
- Shared: role switcher, notifications, theme toggle (light/dark), desktop collapsible rail, mobile drawer. Rail collapse and drawer are independent states; the drawer closes via scrim, X or Escape.
- Visual system: Swiss Modernism + Premium Fintech + Minimalist SaaS; tokens and component styles in `app/globals.css`; no component library.
- Feedback: inline validation, disabled/pending buttons, confirmation dialogs for irreversible actions (reject/cancel/return/resolve), empty states, error banners, and toasts.

## 8. Tests

### Unit (`npm test`, 13 files)

`fulfillment`, `orders`, `catalog`, `finance`, `reconciliation`, `complaints`, `reviews`, `triage`, `trust`, `metrics`, `format`, `domain-edge` plus the API suite file (skipped without `INTEGRATION=1`). They cover the pure rules, money formatting, edge cases, and view models.

### Live API (`INTEGRATION=1 npm run test:integration`)

Runs against a started server (default `http://localhost:3000`). It creates its own delivered fixtures (product → single-use link → order → full lifecycle) so it is repeatable without reseeding, and it uses test-row isolation. Covered: unauthenticated/cross-role rejection, buyer scoping, test-mode idempotency and hiding, invalid/stale inputs, expired link 410, derived reconciliation, triage, two-way complaint threads, double-blind reviews and moderation, cancellation releasing stock, and a full catalogue-to-settlement lifecycle.

### Browser (`npm run test:browser`)

Reseeds the demo database, then runs two raw-CDP suites in headless Chrome through real pointer and keyboard input:

- `tests/browser/sidebar.e2e.mjs` (89 checks): role navigation, rail collapse/tooltip, mobile drawer, theme, complaint report → reply → resolve → appeal, review moderation, accessibility basics.
- `tests/browser/commerce.e2e.mjs` (27 checks): product create/edit/archive/restore, link creation and exhaustion, approval/packing/dispatch/delivery, failed attempt/redelivery, return, buyer cancellation rules, stock 4 → 1, concurrent approval (one 200, one 409), per-link order counts, reload persistence.

Requirements: Chrome installed (or `CHROME_PATH`), a production build served on port 3000, and free CDP port 9333 (the harness refuses to attach to a stale browser). Artifacts: `tests/browser/artifacts/` (git-ignored). Do not accept DOM presence as proof: the suites assert persisted database state and observable outcomes.

## 9. Environment variables

Names and behaviour only; no secret values are recorded here.

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | none | PostgreSQL connection string. Used by the app, seed, migrations, cleanup and integration tests. Missing → explicit startup error. |
| `SESSION_SECRET` | Production: yes | Dev fallback derived from `DATABASE_URL` with a warning | Minimum 32 characters in production or session creation throws. Rotating it invalidates existing cookies. |
| `DEMO_MODE` | No | `true` outside production, `false` in production | Enables identity switching and test-row creation. Must be explicitly `true` in production to allow the demo sign-in. |
| `NEXT_PUBLIC_DEMO_MODE` | No | mirrors `DEMO_MODE` | Client-visible demo flag. |
| `DEMO_OTP` | No | `123456` | Simulated checkout verification code. |
| `NEXT_PUBLIC_APP_NAME` | No | `COD Master` | Present in `.env.example`; not read by current runtime code. |
| `INTEGRATION` | Test only | unset | `1` enables the live API suite. |
| `API_BASE_URL` | Test only | `http://localhost:3000` | Target for the live API suite. |
| `CHROME_PATH` | Test only | auto-detected | Chrome executable for the browser harness. |

`.env.local` is git-ignored and currently defines `DATABASE_URL`, `DEMO_MODE`, `SESSION_SECRET`. `.env.example` contains placeholders only. Never commit real values, and never place the database password in documentation, logs or test output.

## 10. Operations runbook

### Start / restart the app

```powershell
# stop the current listener
Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object OwningProcess
Stop-Process -Id <pid>

# production
npm run build
npm run start -- -p 3000

# development (Turbopack)
npm run dev
```

Health: `http://localhost:3000/` renders the demo sign-in; protected APIs return 401 until a session exists; `GET /api/db-check` requires an admin session.

### Restart the database

```powershell
Get-Service postgresql-x64-17
Restart-Service postgresql-x64-17        # elevated PowerShell
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U cod_master_app -d cod_master_local -c "select 1"
```

### Reset demo data vs. clean test rows

```powershell
npm run db:seed           # destructive: drops/recreates schema, reseeds demo data
npm run db:cleanup-test   # deletes only is_test rows, returns reservations
npm run db:migrate        # additive; see the ledger caveat in section 5
```

### Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| 401 on every API | No `cod_session` cookie; sign in via the demo selector. |
| App throws "DATABASE_URL is not configured" | `.env.local` missing or not loaded by the process. |
| Production session creation throws about `SESSION_SECRET` | Set a 32+ character secret. |
| Port 3000 already in use | Find the PID above and stop it; do not start two `next start` processes. |
| Browser suite cannot attach / wrong tab | A crashed run left Chrome on CDP port 9333; kill it and rerun. |
| `npm run lint` fails | Expected: Next.js 16 removed `next lint`; there is no ESLint config. Use `npm run typecheck`. |
| Seed then migrate changes stock to 100 | Migration 006 backfill after the ledger was dropped by the seed; see section 5. |
| PowerShell mangles `node -e "..."` | Known local quoting issue; write a temporary script file instead. |
| Unexpected zeros in link order counts | Historical bug: a hardcoded `is_test` filter; fixed in the committed code. Verify you are not on an older build. |

## 11. Known bugs, limitations and incomplete functionality

1. **`npm run lint` is non-functional.** `next lint` was removed in Next.js 16 and no ESLint configuration is installed. Type checking is the enforced static gate.
2. **`db:seed` drops the migration ledger.** A subsequent `db:migrate` re-runs 005 and 006; 006 can raise zero-stock products to 100. Documented, not fixed, to preserve existing behaviour.
3. **No courier integration.** Dispatch, in-transit, out-for-delivery, attempts and returns are manual records, explicitly labelled. There are no webhooks or fabricated scans.
4. **Simulated authentication and OTP.** Demo identity switching, no passwords, no identity provider, fixed verification code (`DEMO_OTP`). Not suitable for production as-is.
5. **Evidence storage is in PostgreSQL.** `bytea` with hash and size, no object storage, virus scanning, retention policies or signed URLs.
6. **No payment gateway or bank settlement feed.** Payment and reconciliation states are recorded manually or derived from imported courier CSV only.
7. **Missing administration surfaces.** No UI for user management, store management, courier configuration or notification preferences; the schema and APIs only cover what the workspace uses.
8. **Single seeded store.** `stores` and `store_members` support multi-store scoping, but there is no store-creation or membership UI.
9. **Product images are URLs only.** No uploads, resizing or validation beyond the string.
10. **Notifications are in-app only.** No email, SMS or push delivery; clients poll.
11. **Reporting is limited.** Finance CSV export exists; there are no order/complaint export or scheduled report jobs.
12. **Browser E2E is Chromium-only** and requires a built server, Chrome, and a reseed. It is not wired into CI (none is configured).
13. **Verification runs leave `is_test` rows** in the demo database; use `db:cleanup-test` when a clean baseline is required.
14. **Migrations are not applied automatically at startup or deploy.**
15. **Search/filter depth is basic** (role lists and queue filters, no full-text search).

## 12. Future development priorities

**P0 — before any real deployment**

1. Replace demo auth with a real identity provider, enforce `SESSION_SECRET`, and set `DEMO_MODE=false`; add CSRF review and rate limiting for checkout/OTP.
2. Decide and implement evidence storage (object storage, retention, access control).
3. Connect a real courier integration (dispatch booking, scan webhooks) or formally keep the manual model with an audit label.
4. Add automated backups, a deploy-time migration step, and monitoring for failed transitions and reconciliation exceptions.

**P1 — next functional increments**

5. Courier API + webhook ingestion, mapping scans to the existing state machine without bypassing validation.
6. Store/user/courier settings screens and membership management.
7. Outbound notifications (email/SMS) with templates and preferences.
8. Scheduled statement import and exception reminders; richer finance exports.
9. Order/complaint CSV exports, saved filters and full-text search.
10. Audit-log viewer for order, complaint, review and payout events.

**P2 — quality and scale**

11. Multi-store UI, stock adjustments/stocktakes, and refund accounting for returns.
12. Accessibility audit (keyboard traps, focus order, contrast in both themes).
13. Internationalisation and currency abstraction.
14. CI pipeline running typecheck, unit, integration and browser suites.
15. Performance work on list queries and indexes as data grows.

## 13. What not to redo

- The 10-phase audit and requirements-to-implementation matrix (completed; summary in section 4).
- The 14-state fulfilment machine, inventory policy and optimistic concurrency (implemented and tested).
- Checkout link security, pricing validation and single-use semantics (implemented and tested).
- Two-party complaints, double-blind reviews and moderation (implemented and tested).
- Payout derivation and verified-settlement rules (implemented and tested).
- The browser harness and suites (implemented; extend them for new behaviour, do not replace them with programmatic clicks).
- The repeatability fixes: integration fixtures own their delivered orders; `test:browser` reseeds first; complaint UI lookups use per-run subjects.

## 14. Git state and recommended commit message

- Implementation commit: `2f840c5 implement end-to-end COD fulfillment and merchant management` (on `main`, pushed to `origin/main`).
- Working tree at audit time: clean; `.env.local`, logs and browser artifacts are ignored.
- Sensitive-file check: only `.env.example` is tracked, and it contains placeholders (`user:password`, empty `SESSION_SECRET`). No credentials are present in tracked files.

These handover changes (README + `PROJECT_HANDOVER.md`) are the only pending edits. Recommended commit:

```
docs: add project handover and operational runbook

- document verified implementation status, architecture, schema and API surface
- record environment variables, restart procedures and verification commands
- capture known limitations and future priorities for the next agent
```

If the repository history is squashed before archiving, use a single subject such as:

```
feat: complete COD commerce operations platform
```

Then tag the archive point (for example `v0.1.0-handover`) so the resumed work starts from a known verified state.
