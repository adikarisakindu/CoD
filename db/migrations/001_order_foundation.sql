CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE stores (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    slug text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    display_name text NOT NULL,
    phone text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    display_reference text NOT NULL UNIQUE,
    store_id uuid NOT NULL REFERENCES stores(id),
    buyer_id uuid NOT NULL REFERENCES users(id),
    currency char(3) NOT NULL DEFAULT 'LKR',
    total_minor bigint NOT NULL CHECK (total_minor >= 0),
    state text NOT NULL DEFAULT 'CONFIRMED'
        CHECK (state IN (
            'CONFIRMED',
            'APPROVED',
            'DISPATCHED',
            'ATTEMPT_FAILED',
            'DELIVERED',
            'RETURNED'
        )),
    confirmed_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE order_lines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    item_name text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0 AND quantity <= 20),
    unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
    line_total_minor bigint GENERATED ALWAYS AS
        (quantity * unit_price_minor) STORED
);

CREATE TABLE order_address_snapshots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
    recipient_name text NOT NULL,
    line1 text NOT NULL,
    line2 text,
    landmark text,
    city text NOT NULL,
    district text NOT NULL,
    postal_code text,
    phone text NOT NULL,
    captured_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX orders_store_created_idx
    ON orders (store_id, created_at DESC);

CREATE INDEX orders_buyer_created_idx
    ON orders (buyer_id, created_at DESC);

CREATE INDEX orders_state_idx
    ON orders (state);
