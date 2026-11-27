-- Fulfilment lifecycle, inventory, merchant catalogue and finance settlement.
--
-- Everything in this file is additive and re-runnable: columns use
-- IF NOT EXISTS, constraints are dropped before they are recreated and the
-- new tables use CREATE TABLE IF NOT EXISTS. Existing operational rows keep
-- their historical values (they are never deleted or rewritten).

-- ---------------------------------------------------------------------------
-- Products: SKU, stock, media and archive state
-- ---------------------------------------------------------------------------

ALTER TABLE products
    ADD COLUMN IF NOT EXISTS sku text,
    ADD COLUMN IF NOT EXISTS image_url text,
    ADD COLUMN IF NOT EXISTS stock_quantity integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS reserved_quantity integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS archived_at timestamptz,
    ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_stock_check;
ALTER TABLE products ADD CONSTRAINT products_stock_check
    CHECK (stock_quantity >= 0 AND reserved_quantity >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS products_store_sku_key
    ON products (store_id, LOWER(sku))
    WHERE sku IS NOT NULL;

CREATE INDEX IF NOT EXISTS products_store_created_idx
    ON products (store_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Checkout links: quantity, usage limits, single-use and customer label
-- ---------------------------------------------------------------------------

ALTER TABLE checkout_links
    ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS max_uses integer,
    ADD COLUMN IF NOT EXISTS used_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS single_use boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS customer_label text,
    ADD COLUMN IF NOT EXISTS note text,
    ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE checkout_links DROP CONSTRAINT IF EXISTS checkout_links_quantity_check;
ALTER TABLE checkout_links ADD CONSTRAINT checkout_links_quantity_check
    CHECK (quantity BETWEEN 1 AND 20);

ALTER TABLE checkout_links DROP CONSTRAINT IF EXISTS checkout_links_usage_check;
ALTER TABLE checkout_links ADD CONSTRAINT checkout_links_usage_check
    CHECK (
        used_count >= 0
        AND (max_uses IS NULL OR max_uses > 0)
        AND (max_uses IS NULL OR used_count <= max_uses)
    );

CREATE INDEX IF NOT EXISTS checkout_links_store_idx
    ON checkout_links (store_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Orders: fulfilment, payment, reconciliation and dispute dimensions
-- ---------------------------------------------------------------------------

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS checkout_link_id uuid REFERENCES checkout_links(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS payment_state text NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS reconciliation_state text NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS dispute_state text NOT NULL DEFAULT 'NONE',
    ADD COLUMN IF NOT EXISTS inventory_state text NOT NULL DEFAULT 'NONE',
    ADD COLUMN IF NOT EXISTS courier_charge_minor bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS approved_at timestamptz,
    ADD COLUMN IF NOT EXISTS dispatched_at timestamptz,
    ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
    ADD COLUMN IF NOT EXISTS returned_at timestamptz,
    ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
    ADD COLUMN IF NOT EXISTS cancellation_reason text,
    ADD COLUMN IF NOT EXISTS rejection_reason text;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_state_check;
ALTER TABLE orders ADD CONSTRAINT orders_state_check
    CHECK (state IN (
        'CONFIRMED',
        'APPROVED',
        'PACKING',
        'READY_FOR_DISPATCH',
        'DISPATCHED',
        'IN_TRANSIT',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'ATTEMPT_FAILED',
        'RETURN_REQUESTED',
        'RETURN_IN_TRANSIT',
        'RETURNED',
        'CANCELLED',
        'REJECTED'
    ));

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_state_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_state_check
    CHECK (payment_state IN ('PENDING', 'COLLECTED', 'SETTLED', 'REFUND_DUE', 'REFUNDED'));

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_reconciliation_state_check;
ALTER TABLE orders ADD CONSTRAINT orders_reconciliation_state_check
    CHECK (reconciliation_state IN ('PENDING', 'MATCHED', 'EXCEPTION'));

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_dispute_state_check;
ALTER TABLE orders ADD CONSTRAINT orders_dispute_state_check
    CHECK (dispute_state IN ('NONE', 'OPEN', 'RESOLVED'));

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_inventory_state_check;
ALTER TABLE orders ADD CONSTRAINT orders_inventory_state_check
    CHECK (inventory_state IN ('NONE', 'RESERVED', 'DISPATCHED', 'RELEASED', 'RETURNED'));

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_courier_charge_check;
ALTER TABLE orders ADD CONSTRAINT orders_courier_charge_check
    CHECK (courier_charge_minor >= 0);

CREATE INDEX IF NOT EXISTS orders_store_state_idx ON orders (store_id, state);
CREATE INDEX IF NOT EXISTS orders_link_idx ON orders (checkout_link_id);

-- ---------------------------------------------------------------------------
-- Store membership: a merchant session may only manage the store it belongs to
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS store_members (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    user_ref text NOT NULL,
    role text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'staff')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (store_id, user_ref)
);

CREATE INDEX IF NOT EXISTS store_members_ref_idx ON store_members (user_ref);

-- Backfill membership for the demo identities so an upgraded database keeps
-- working without any manual step. Existing rows are never modified.
INSERT INTO store_members (store_id, user_ref, role)
SELECT id, 'demo-owner', 'owner' FROM stores
ORDER BY created_at ASC
LIMIT 1
ON CONFLICT DO NOTHING;

INSERT INTO store_members (store_id, user_ref, role)
SELECT id, 'demo-finance', 'staff' FROM stores
ORDER BY created_at ASC
LIMIT 1
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- Immutable fulfilment event history
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS order_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    event_type text NOT NULL,
    actor_role text NOT NULL CHECK (actor_role IN ('merchant', 'buyer', 'finance', 'admin', 'system')),
    actor_ref text NOT NULL,
    from_state text,
    to_state text,
    reason text,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    is_test boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events (order_id, created_at);
CREATE INDEX IF NOT EXISTS order_events_created_idx ON order_events (created_at DESC);

-- Product snapshot columns on the historical order line. Legacy rows keep
-- NULL and continue to render from the copied item_name/unit_price columns.
ALTER TABLE order_lines
    ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES products(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS sku text;

-- ---------------------------------------------------------------------------
-- Payout settlement lifecycle
-- ---------------------------------------------------------------------------

ALTER TABLE payouts
    ADD COLUMN IF NOT EXISTS resolution_state text NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS resolution_note text,
    ADD COLUMN IF NOT EXISTS resolved_by text,
    ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
    ADD COLUMN IF NOT EXISTS import_batch text,
    ADD COLUMN IF NOT EXISTS courier text,
    ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

ALTER TABLE payouts DROP CONSTRAINT IF EXISTS payouts_resolution_state_check;
ALTER TABLE payouts ADD CONSTRAINT payouts_resolution_state_check
    CHECK (resolution_state IN ('PENDING', 'RESOLVED'));

CREATE TABLE IF NOT EXISTS payout_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payout_id uuid NOT NULL REFERENCES payouts(id) ON DELETE CASCADE,
    event_type text NOT NULL,
    actor_ref text NOT NULL,
    note text,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    is_test boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payout_events_payout_idx ON payout_events (payout_id, created_at);

-- ---------------------------------------------------------------------------
-- Notifications may now point at an order event stream
-- ---------------------------------------------------------------------------

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_target_view_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_target_view_check
    CHECK (target_view IN ('complaints', 'reviews', 'orders'));
