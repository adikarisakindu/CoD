CREATE SEQUENCE IF NOT EXISTS order_ref_seq START 1049;

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS courier text,
    ADD COLUMN IF NOT EXISTS waybill text;

CREATE UNIQUE INDEX IF NOT EXISTS orders_waybill_unique_idx
    ON orders (waybill)
    WHERE waybill IS NOT NULL;

CREATE TABLE products (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id uuid NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE checkout_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token text NOT NULL UNIQUE,
    store_id uuid NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
    delivery_fee_minor bigint NOT NULL CHECK (delivery_fee_minor >= 0),
    active boolean NOT NULL DEFAULT true,
    expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    display_reference text NOT NULL UNIQUE,
    order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    subject text NOT NULL,
    state text NOT NULL DEFAULT 'AWAITING_BUYER'
        CHECK (state IN ('AWAITING_BUYER', 'REVIEW', 'APPEALED', 'RESOLVED')),
    category text NOT NULL DEFAULT 'UNKNOWN'
        CHECK (category IN ('UNKNOWN', 'BUYER_RELATED', 'SELLER_RELATED', 'COURIER_RELATED', 'SHARED')),
    remark text NOT NULL,
    ai_prediction text,
    ai_confidence numeric(4, 3),
    evidence_count integer NOT NULL DEFAULT 0 CHECK (evidence_count >= 0),
    reviewer_note text,
    decided_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE INDEX cases_order_idx ON cases (order_id);
CREATE INDEX cases_state_idx ON cases (state);

CREATE TABLE payouts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    display_reference text NOT NULL UNIQUE,
    waybill text NOT NULL,
    order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
    payout_ref text NOT NULL,
    gross_minor bigint NOT NULL CHECK (gross_minor >= 0),
    deduction_minor bigint NOT NULL CHECK (deduction_minor >= 0),
    net_minor bigint NOT NULL CHECK (net_minor >= 0),
    expected_minor bigint NOT NULL DEFAULT 0 CHECK (expected_minor >= 0),
    status text NOT NULL DEFAULT 'UNMATCHED'
        CHECK (status IN ('MATCHED', 'SHORT', 'UNMATCHED', 'DUPLICATE')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payouts_waybill_idx ON payouts (waybill);
