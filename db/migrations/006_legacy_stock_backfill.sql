-- Backfill stock for catalogue rows that predate inventory tracking.
--
-- Migration 005 introduced products.stock_quantity with a zero default. Rows
-- that already existed were never stock-counted, so a zero would make every
-- pre-existing checkout link and direct order look sold out. This runs once at
-- upgrade time only (the ledger records it), and only touches rows that still
-- have no stock and no reservation. Merchant-entered values written after the
-- upgrade are never modified.

UPDATE products
SET stock_quantity = 100,
    updated_at = now()
WHERE stock_quantity = 0
  AND reserved_quantity = 0;
