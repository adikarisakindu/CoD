-- Audit hardening: identity binding, idempotent order creation and test-data isolation.

-- Bind an application session identity to a customer record instead of matching
-- on a mutable display name.
ALTER TABLE users ADD COLUMN IF NOT EXISTS external_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS users_external_ref_key
    ON users (external_ref)
    WHERE external_ref IS NOT NULL;

-- Cash-on-delivery lookups are always by phone during guest checkout.
CREATE INDEX IF NOT EXISTS users_phone_idx ON users (phone);

-- Rows created by automated end-to-end runs are flagged so operational views
-- can exclude them without deleting the audit trail.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS orders_is_test_idx ON orders (is_test);
CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at DESC);

-- Reconciliation reads every payout for a waybill to detect repeats.
CREATE INDEX IF NOT EXISTS payouts_waybill_created_idx ON payouts (waybill, created_at);

-- A derived reconciliation can classify an over-remittance, so the stored
-- status vocabulary must accept it even though imports rarely set it.
ALTER TABLE payouts DROP CONSTRAINT IF EXISTS payouts_status_check;
ALTER TABLE payouts ADD CONSTRAINT payouts_status_check
    CHECK (status IN ('MATCHED', 'SHORT', 'OVERPAID', 'UNMATCHED', 'DUPLICATE'));

-- One durable response per client retry key. The unique primary key plus a
-- transaction-scoped advisory lock makes concurrent retries replay the first
-- successful order instead of creating a duplicate.
CREATE TABLE IF NOT EXISTS order_requests (
    idempotency_key text PRIMARY KEY,
    order_id uuid REFERENCES orders (id) ON DELETE CASCADE,
    response jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_requests_order_idx ON order_requests (order_id);

-- Demo buyer session binding (no-op when the seed already set it).
UPDATE users
SET external_ref = 'demo-buyer'
WHERE display_name = 'Nadeesha Perera'
  AND external_ref IS NULL;
