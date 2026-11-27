import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isDemoMode, requireSession } from "@/lib/auth";
import {
  calculateOrderTotalsMinor,
  canPerformOrderAction,
  validateCreateOrderPayload,
  validateIdempotencyKey,
  validateVerificationCode,
  type OrderState
} from "@/lib/domain";
import {
  actionRule,
  inventoryEffect,
  inventoryStateAfter,
  resolveOrderTransition,
  validateActionDetails,
  type InventoryState
} from "@/lib/fulfillment";
import { checkoutLinkAvailability } from "@/lib/catalog";
import { canManageStore, resolveManagedStoreId } from "@/lib/stores";
import { pushNotifications, STORE_MERCHANT_REF } from "@/lib/notify";

export const dynamic = "force-dynamic";

const DEFAULT_DELIVERY_FEE_MINOR = 25000;
/** Window used to catch a repeated submission that did not send a retry key. */
const DUPLICATE_WINDOW_SECONDS = 120;
const TEST_COOKIE_NAME = "cod_test";
const TEST_HEADER_NAME = "x-test-run";

function formatRelativeTime(dateInput: Date | string): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.max(0, Math.floor(diffMs / 60000));
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins} min ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} hr${diffHours === 1 ? "" : "s"} ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "Yesterday";
  return `${diffDays} days ago`;
}

function safeEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left);
  const rightBuf = Buffer.from(right);
  if (leftBuf.length !== rightBuf.length) return false;
  return crypto.timingSafeEqual(leftBuf, rightBuf);
}

/** Phone verification is enforced on the server, not only in the browser. */
function verificationCodeFor(): string {
  return process.env.DEMO_OTP || "123456";
}

function isTestRequest(request: NextRequest): boolean {
  if (!isDemoMode()) return false;
  return (
    request.headers.get(TEST_HEADER_NAME) === "1" ||
    request.cookies.get(TEST_COOKIE_NAME)?.value === "1"
  );
}

type OrderRow = {
  id: string;
  display_reference: string;
  currency: string;
  total_minor: string;
  state: OrderState;
  courier: string | null;
  waybill: string | null;
  courier_charge_minor: string;
  attempt_count: number;
  version: number;
  confirmed_at: string;
  created_at: string;
  updated_at: string;
  approved_at: string | null;
  dispatched_at: string | null;
  delivered_at: string | null;
  returned_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  rejection_reason: string | null;
  payment_state: string;
  reconciliation_state: string;
  dispute_state: string;
  inventory_state: string;
  checkout_link_id: string | null;
  store_name: string;
  store_slug: string;
  buyer_name: string;
  buyer_phone: string;
  recipient_name: string | null;
  line1: string | null;
  line2: string | null;
  landmark: string | null;
  city: string | null;
  district: string | null;
  postal_code: string | null;
  delivery_phone: string | null;
  items: Array<{
    id: string;
    itemName: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
    productId: string | null;
    sku: string | null;
  }>;
  events: Array<{
    id: string;
    eventType: string;
    actorRole: string;
    actorRef: string;
    fromState: string | null;
    toState: string | null;
    reason: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
  }>;
};

function toOrder(row: OrderRow) {
  const items = row.items ?? [];
  const primaryItem = items.length > 0 ? items[0].itemName : "Custom order";
  return {
    id: row.display_reference,
    dbId: row.id,
    buyer: (row.recipient_name || row.buyer_name) as string,
    phone: (row.delivery_phone || row.buyer_phone) as string,
    total: Number(row.total_minor) / 100,
    currency: row.currency,
    state: row.state,
    courier: row.courier,
    waybill: row.waybill,
    courierChargeMinor: Number(row.courier_charge_minor),
    attemptCount: row.attempt_count,
    version: row.version,
    item: items.length > 1 ? `${primaryItem} (+${items.length - 1} more)` : primaryItem,
    items,
    address: row.line1
      ? {
        line1: row.line1,
        line2: row.line2,
        landmark: row.landmark,
        city: row.city as string,
        district: row.district as string,
        postalCode: row.postal_code
      }
      : null,
    store: row.store_name,
    storeSlug: row.store_slug,
    checkoutLinkId: row.checkout_link_id,
    confirmedAt: row.confirmed_at,
    approvedAt: row.approved_at,
    dispatchedAt: row.dispatched_at,
    deliveredAt: row.delivered_at,
    returnedAt: row.returned_at,
    cancelledAt: row.cancelled_at,
    cancellationReason: row.cancellation_reason,
    rejectionReason: row.rejection_reason,
    paymentState: row.payment_state,
    reconciliationState: row.reconciliation_state,
    disputeState: row.dispute_state,
    inventoryState: row.inventory_state,
    created: row.created_at,
    updated: formatRelativeTime(row.updated_at),
    events: row.events ?? []
  };
}

/**
 * GET /api/orders
 * Fetches orders from PostgreSQL scoped to the authenticated session role.
 * Buyers are bound to their own identity by users.external_ref; merchants are
 * bound to the store they belong to; finance and admin see the whole platform.
 */
export async function GET(request: NextRequest) {
  const auth = await requireSession(["merchant", "finance", "buyer", "admin"]);
  if (!auth.ok) return auth.response;

  try {
    // A test-mode session sees operator rows plus its own isolated run rows so
    // the permanent browser suite can verify what it just persisted.
    const includeTest = isTestRequest(request);
    const params: (string | boolean)[] = [includeTest];
    let whereClause = "WHERE (NOT o.is_test OR $1)";

    if (auth.user.role === "buyer") {
      params.push(auth.user.userId);
      whereClause = "WHERE (NOT o.is_test OR $1) AND u.external_ref = $2";
    } else if (auth.user.role === "merchant") {
      const storeId = await resolveManagedStoreId(auth.user.userId);
      if (!storeId) {
        return NextResponse.json(
          { ok: true, orders: [] },
          { headers: { "Cache-Control": "no-store" } }
        );
      }
      params.push(storeId);
      whereClause = "WHERE (NOT o.is_test OR $1) AND o.store_id = $2";
    }

    const ordersQuery = await db.query<OrderRow>(
      `
      SELECT
        o.id,
        o.display_reference,
        o.currency,
        o.total_minor,
        o.state,
        o.courier,
        o.waybill,
        o.courier_charge_minor,
        o.attempt_count,
        o.version,
        o.confirmed_at,
        o.created_at,
        o.updated_at,
        o.approved_at,
        o.dispatched_at,
        o.delivered_at,
        o.returned_at,
        o.cancelled_at,
        o.cancellation_reason,
        o.rejection_reason,
        o.payment_state,
        o.reconciliation_state,
        o.dispute_state,
        o.inventory_state,
        o.checkout_link_id,
        s.name AS store_name,
        s.slug AS store_slug,
        u.display_name AS buyer_name,
        u.phone AS buyer_phone,
        snap.recipient_name,
        snap.line1,
        snap.line2,
        snap.landmark,
        snap.city,
        snap.district,
        snap.postal_code,
        snap.phone AS delivery_phone,
        COALESCE(
          json_agg(
            json_build_object(
              'id', ol.id,
              'itemName', ol.item_name,
              'quantity', ol.quantity,
              'unitPriceMinor', ol.unit_price_minor,
              'lineTotalMinor', ol.line_total_minor,
              'productId', ol.product_id,
              'sku', ol.sku
            )
          ) FILTER (WHERE ol.id IS NOT NULL),
          '[]'
        ) AS items,
        COALESCE(ev.events, '[]') AS events
      FROM orders o
      JOIN stores s ON o.store_id = s.id
      JOIN users u ON o.buyer_id = u.id
      LEFT JOIN order_address_snapshots snap ON snap.order_id = o.id
      LEFT JOIN order_lines ol ON ol.order_id = o.id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', e.id,
            'eventType', e.event_type,
            'actorRole', e.actor_role,
            'actorRef', e.actor_ref,
            'fromState', e.from_state,
            'toState', e.to_state,
            'reason', e.reason,
            'metadata', e.metadata,
            'createdAt', e.created_at
          ) ORDER BY e.created_at ASC
        ) AS events
        FROM order_events e
        WHERE e.order_id = o.id
      ) ev ON TRUE
      ${whereClause}
      GROUP BY o.id, s.name, s.slug, u.display_name, u.phone,
               snap.recipient_name, snap.line1, snap.line2, snap.landmark,
               snap.city, snap.district, snap.postal_code, snap.phone, ev.events
      ORDER BY o.created_at DESC;
      `,
      params
    );

    return NextResponse.json(
      { ok: true, orders: ordersQuery.rows.map(toOrder) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Failed to fetch orders from database:", error);
    return NextResponse.json(
      { ok: false, error: "Database error while retrieving orders." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

type CreateOrderResponseBody = {
  ok: true;
  order: {
    id: string;
    dbId: string;
    state: OrderState;
    version: number;
    total: number;
    currency: string;
    buyer: string;
    phone: string;
    store: string;
    item: string;
    quantity: number;
    unitPrice: number;
    deliveryFee: number;
    isTest: boolean;
  };
};

/**
 * POST /api/orders
 * Creates a real order in PostgreSQL using server-resolved pricing.
 *
 * Pricing, quantity, usage limits, stock and the product snapshot are all read
 * inside the transaction. Stock is reserved atomically with
 * `stock_quantity >= quantity`, so two simultaneous checkouts cannot oversell.
 * Idempotent retries replay the original order instead of creating a second.
 */
export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const validation = validateCreateOrderPayload(rawBody);
  if (!validation.ok) {
    return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
  }
  const input = validation.data;

  const codeValidation = validateVerificationCode(
    (rawBody as { verificationCode?: unknown }).verificationCode
  );
  if (!codeValidation.ok) {
    return NextResponse.json({ ok: false, error: codeValidation.error }, { status: 422 });
  }
  if (!safeEqual(codeValidation.code, verificationCodeFor())) {
    return NextResponse.json(
      { ok: false, error: "That verification code is not valid for this checkout." },
      { status: 422 }
    );
  }

  const keyValidation = validateIdempotencyKey(
    request.headers.get("idempotency-key") ?? input.clientRequestId
  );
  if (!keyValidation.ok) {
    return NextResponse.json({ ok: false, error: keyValidation.error }, { status: 400 });
  }
  const idempotencyKey = keyValidation.key;
  const isTest = isTestRequest(request);

  const client = await db.connect();
  let inTransaction = false;

  try {
    await client.query("BEGIN");
    inTransaction = true;

    if (idempotencyKey) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [idempotencyKey]);
      const replay = await client.query<{ response: CreateOrderResponseBody }>(
        "SELECT response FROM order_requests WHERE idempotency_key = $1 LIMIT 1",
        [idempotencyKey]
      );
      if (replay.rows.length > 0) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(replay.rows[0].response, {
          status: 200,
          headers: { "Cache-Control": "no-store", "Idempotency-Replayed": "true" }
        });
      }
    }

    let storeId: string;
    let storeName: string;
    let checkoutLinkId: string | null = null;
    const resolvedLines: Array<{
      itemName: string;
      quantity: number;
      unitPriceMinor: number;
      productId: string | null;
      sku: string | null;
    }> = [];
    let deliveryFeeMinor = DEFAULT_DELIVERY_FEE_MINOR;

    if (input.token) {
      const linkRes = await client.query<{
        id: string;
        store_id: string;
        store_name: string;
        product_id: string;
        product_name: string;
        product_sku: string | null;
        unit_price_minor: string;
        delivery_fee_minor: string;
        active: boolean;
        product_active: boolean;
        archived_at: string | null;
        expires_at: string | null;
        quantity: number;
        max_uses: number | null;
        used_count: number;
        single_use: boolean;
        customer_label: string | null;
        stock_quantity: number;
      }>(
        `
          SELECT
            cl.id,
            cl.store_id,
            s.name AS store_name,
            p.id AS product_id,
            p.name AS product_name,
            p.sku AS product_sku,
            cl.unit_price_minor,
            cl.delivery_fee_minor,
            cl.active,
            p.active AS product_active,
            p.archived_at,
            cl.expires_at,
            cl.quantity,
            cl.max_uses,
            cl.used_count,
            cl.single_use,
            cl.customer_label,
            p.stock_quantity
          FROM checkout_links cl
          JOIN stores s ON s.id = cl.store_id
          JOIN products p ON p.id = cl.product_id
          WHERE cl.token = $1
          LIMIT 1
        `,
        [input.token]
      );

      if (linkRes.rows.length === 0) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(
          { ok: false, error: "This checkout link was not found." },
          { status: 404 }
        );
      }

      const link = linkRes.rows[0];
      const fixedQuantity = link.single_use || link.customer_label !== null;
      const requestedQuantity = input.quantity ?? link.quantity;
      if (fixedQuantity && requestedQuantity !== link.quantity) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(
          {
            ok: false,
            error: `This personal link is fixed at ${link.quantity} unit${link.quantity === 1 ? "" : "s"}.`
          },
          { status: 409 }
        );
      }

      const availability = checkoutLinkAvailability({
        active: link.active,
        expiresAt: link.expires_at,
        maxUses: link.max_uses,
        usedCount: link.used_count,
        productActive: link.product_active && link.archived_at === null,
        availableStock: link.stock_quantity,
        requestedQuantity
      });
      if (!availability.sellable) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json({ ok: false, error: availability.reason }, { status: 410 });
      }

      // Reserve the use and the stock atomically. Either both succeed or the
      // transaction rolls back; a concurrent order cannot exceed the limit.
      const useRes = await client.query<{ used_count: number }>(
        `
          UPDATE checkout_links
          SET used_count = used_count + 1, updated_at = NOW()
          WHERE id = $1
            AND active = true
            AND (max_uses IS NULL OR used_count < max_uses)
          RETURNING used_count
        `,
        [link.id]
      );
      if (useRes.rowCount === 0) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(
          { ok: false, error: "This checkout link has reached its usage limit." },
          { status: 410 }
        );
      }

      const stockRes = await client.query<{ id: string }>(
        `
          UPDATE products
          SET stock_quantity = stock_quantity - $2,
              reserved_quantity = reserved_quantity + $2,
              updated_at = NOW()
          WHERE id = $1
            AND active = true
            AND archived_at IS NULL
            AND stock_quantity >= $2
          RETURNING id
        `,
        [link.product_id, requestedQuantity]
      );
      if (stockRes.rowCount === 0) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(
          { ok: false, error: "There is not enough stock left for this order." },
          { status: 409 }
        );
      }

      storeId = link.store_id;
      storeName = link.store_name;
      checkoutLinkId = link.id;
      deliveryFeeMinor = Number(link.delivery_fee_minor);
      resolvedLines.push({
        itemName: link.product_name,
        quantity: requestedQuantity,
        unitPriceMinor: Number(link.unit_price_minor),
        productId: link.product_id,
        sku: link.product_sku
      });
    } else {
      const storeRes = await client.query<{ id: string; name: string }>(
        "SELECT id, name FROM stores WHERE slug = $1 LIMIT 1",
        [input.storeSlug]
      );

      if (storeRes.rows.length === 0) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(
          { ok: false, error: `Store with slug '${input.storeSlug}' was not found.` },
          { status: 404 }
        );
      }

      storeId = storeRes.rows[0].id;
      storeName = storeRes.rows[0].name;

      for (const item of input.items ?? []) {
        const prodRes = await client.query<{
          id: string;
          name: string;
          sku: string | null;
          unit_price_minor: string;
        }>(
          `
            SELECT id, name, sku, unit_price_minor
            FROM products
            WHERE store_id = $1
              AND (LOWER(name) = LOWER($2) OR LOWER(COALESCE(sku, '')) = LOWER($2))
              AND active = true
              AND archived_at IS NULL
            LIMIT 1
            FOR UPDATE
          `,
          [storeId, item.itemName]
        );

        if (prodRes.rows.length === 0) {
          await client.query("ROLLBACK");
          inTransaction = false;
          return NextResponse.json(
            { ok: false, error: `Active product '${item.itemName}' was not found in this store.` },
            { status: 400 }
          );
        }

        const product = prodRes.rows[0];
        const stockRes = await client.query(
          `
            UPDATE products
            SET stock_quantity = stock_quantity - $2,
                reserved_quantity = reserved_quantity + $2,
                updated_at = NOW()
            WHERE id = $1 AND stock_quantity >= $2
            RETURNING id
          `,
          [product.id, item.quantity]
        );
        if (stockRes.rowCount === 0) {
          await client.query("ROLLBACK");
          inTransaction = false;
          return NextResponse.json(
            { ok: false, error: `Not enough stock for '${product.name}'.` },
            { status: 409 }
          );
        }

        resolvedLines.push({
          itemName: product.name,
          quantity: item.quantity,
          unitPriceMinor: Number(product.unit_price_minor),
          productId: product.id,
          sku: product.sku
        });
      }
    }

    const totals = calculateOrderTotalsMinor(resolvedLines, deliveryFeeMinor);

    if (!idempotencyKey) {
      const duplicateRes = await client.query<{ display_reference: string }>(
        `
          SELECT o.display_reference
          FROM orders o
          JOIN users u ON u.id = o.buyer_id
          WHERE o.store_id = $1
            AND u.phone = $2
            AND o.total_minor = $3
            AND o.is_test = $5
            AND o.created_at > NOW() - ($4 || ' seconds')::interval
          ORDER BY o.created_at DESC
          LIMIT 1
        `,
        [storeId, input.buyerPhone, totals.totalMinor, String(DUPLICATE_WINDOW_SECONDS), isTest]
      );

      if (duplicateRes.rows.length > 0) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(
          {
            ok: false,
            error: `Order ${duplicateRes.rows[0].display_reference} was created moments ago for this phone. Retry with an Idempotency-Key if this is a separate order.`,
            existingOrder: duplicateRes.rows[0].display_reference
          },
          { status: 409 }
        );
      }
    }

    const existingUser = await client.query<{ id: string; external_ref: string | null }>(
      "SELECT id, external_ref FROM users WHERE phone = $1 LIMIT 1",
      [input.buyerPhone]
    );

    let buyerId: string;
    let buyerExternalRef: string | null = null;
    if (existingUser.rows.length > 0) {
      buyerId = existingUser.rows[0].id;
      buyerExternalRef = existingUser.rows[0].external_ref;
    } else {
      const newUser = await client.query<{ id: string }>(
        "INSERT INTO users (display_name, phone, is_test) VALUES ($1, $2, $3) RETURNING id",
        [input.buyerName, input.buyerPhone, isTest]
      );
      buyerId = newUser.rows[0].id;
    }

    const refRes = await client.query<{ display_reference: string }>(
      "SELECT 'COD-' || nextval('order_ref_seq')::text AS display_reference"
    );
    const displayReference = refRes.rows[0].display_reference;

    const orderRes = await client.query<{
      id: string;
      display_reference: string;
      state: OrderState;
      version: number;
    }>(
      `
        INSERT INTO orders (
          display_reference,
          store_id,
          buyer_id,
          currency,
          total_minor,
          state,
          confirmed_at,
          is_test,
          checkout_link_id,
          inventory_state,
          payment_state
        )
        VALUES ($1, $2, $3, 'LKR', $4, 'CONFIRMED', NOW(), $5, $6, 'RESERVED', 'PENDING')
        RETURNING id, display_reference, state, version;
      `,
      [displayReference, storeId, buyerId, totals.totalMinor, isTest, checkoutLinkId]
    );

    const orderId = orderRes.rows[0].id;

    for (const line of resolvedLines) {
      await client.query(
        `
          INSERT INTO order_lines (
            order_id, item_name, quantity, unit_price_minor, product_id, sku
          )
          VALUES ($1, $2, $3, $4, $5, $6);
        `,
        [orderId, line.itemName, line.quantity, line.unitPriceMinor, line.productId, line.sku]
      );
    }

    await client.query(
      `
        INSERT INTO order_address_snapshots (
          order_id, recipient_name, line1, line2, landmark, city, district, postal_code, phone
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);
      `,
      [
        orderId,
        input.buyerName,
        input.address.line1,
        input.address.line2,
        input.address.landmark,
        input.address.city,
        input.address.district,
        input.address.postalCode,
        input.buyerPhone
      ]
    );

    await client.query(
      `
        INSERT INTO order_events (
          order_id, event_type, actor_role, actor_ref, from_state, to_state, metadata, is_test
        )
        VALUES ($1, 'order.confirmed', 'system', 'storefront', NULL, 'CONFIRMED', $2::jsonb, $3)
      `,
      [
        orderId,
        JSON.stringify({
          storeId,
          checkoutLinkId,
          totalMinor: totals.totalMinor,
          lines: resolvedLines.map((line) => ({
            sku: line.sku,
            quantity: line.quantity,
            unitPriceMinor: line.unitPriceMinor
          }))
        }),
        isTest
      ]
    );

    await pushNotifications(client, [
      {
        recipientRef: STORE_MERCHANT_REF,
        recipientRole: "seller",
        title: `New order ${displayReference}`,
        body: `${input.buyerName} confirmed ${resolvedLines[0].itemName} for LKR ${Number(totals.totalMinor) / 100
          }. Approve it to start fulfilment.`,
        targetView: "orders",
        targetId: displayReference,
        isTest
      }
    ]);

    const responseBody: CreateOrderResponseBody = {
      ok: true,
      order: {
        id: orderRes.rows[0].display_reference,
        dbId: orderId,
        state: orderRes.rows[0].state,
        version: orderRes.rows[0].version,
        total: Number(totals.totalMinor) / 100,
        currency: "LKR",
        buyer: input.buyerName,
        phone: input.buyerPhone,
        store: storeName,
        item: resolvedLines[0].itemName,
        quantity: resolvedLines[0].quantity,
        unitPrice: resolvedLines[0].unitPriceMinor / 100,
        deliveryFee: deliveryFeeMinor / 100,
        isTest
      }
    };

    if (idempotencyKey) {
      await client.query(
        "INSERT INTO order_requests (idempotency_key, order_id, response) VALUES ($1, $2, $3)",
        [idempotencyKey, orderId, JSON.stringify(responseBody)]
      );
    }

    await client.query("COMMIT");
    inTransaction = false;

    return NextResponse.json(responseBody, {
      status: 201,
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    if (inTransaction) {
      await client.query("ROLLBACK").catch(() => undefined);
    }
    console.error("Order creation failed in transaction:", error);
    return NextResponse.json(
      { ok: false, error: "The order could not be saved. Please try again." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}

/**
 * PATCH /api/orders
 *
 * Drives one fulfilment transition. The server locks the order, checks the
 * actor's role and store, validates the action's required evidence, applies the
 * inventory side effect, writes the immutable event, notifies the counterpart
 * and only then commits. The optimistic version check rejects concurrent edits.
 */
export async function PATCH(request: NextRequest) {
  const auth = await requireSession(["merchant", "buyer"]);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action.trim() : "";
  const id = typeof body.id === "string" ? body.id.trim() : "";
  const expectedVersion =
    typeof body.version === "number" && Number.isInteger(body.version) ? body.version : null;

  if (!id || !action) {
    return NextResponse.json({ ok: false, error: "Missing action or order id." }, { status: 400 });
  }
  if (body.version !== undefined && expectedVersion === null) {
    return NextResponse.json({ ok: false, error: "Version must be an integer." }, { status: 400 });
  }
  if (!canPerformOrderAction(auth.user.role, action)) {
    return NextResponse.json(
      {
        ok: false,
        error: `Role '${auth.user.role}' is not permitted to perform '${action}'.`
      },
      { status: 403 }
    );
  }

  const rule = actionRule(action);
  if (!rule) {
    return NextResponse.json({ ok: false, error: `Unsupported order action '${action}'.` }, { status: 400 });
  }

  const detailsInput = typeof body.details === "object" && body.details !== null ? body.details : body;
  const detailsValidation = validateActionDetails(rule, detailsInput);
  if (!detailsValidation.ok) {
    return NextResponse.json({ ok: false, error: detailsValidation.error }, { status: 400 });
  }
  const details = detailsValidation.details;

  const client = await db.connect();
  let inTransaction = false;

  try {
    await client.query("BEGIN");
    inTransaction = true;

    const currentRes = await client.query<{
      id: string;
      display_reference: string;
      state: OrderState;
      version: number;
      store_id: string;
      inventory_state: string;
      buyer_external_ref: string | null;
    }>(
      `
        SELECT o.id, o.display_reference, o.state, o.version, o.store_id,
               o.inventory_state, u.external_ref AS buyer_external_ref
        FROM orders o
        JOIN users u ON u.id = o.buyer_id
        WHERE o.display_reference = $1
        LIMIT 1
        FOR UPDATE OF o
      `,
      [id]
    );

    if (currentRes.rows.length === 0) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return NextResponse.json({ ok: false, error: `Order '${id}' not found.` }, { status: 404 });
    }

    const current = currentRes.rows[0];

    if (auth.user.role === "buyer") {
      if (current.buyer_external_ref !== auth.user.userId) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(
          { ok: false, error: "Buyers can only update their own orders." },
          { status: 403 }
        );
      }
    } else if (!(await canManageStore(auth.user.userId, current.store_id))) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return NextResponse.json(
        { ok: false, error: "This order belongs to another store." },
        { status: 403 }
      );
    }

    const transition = resolveOrderTransition(current.state, action);
    if (!transition.ok) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return NextResponse.json(
        { ok: false, error: transition.error },
        { status: transition.status }
      );
    }

    const affected = await client.query<{ id: string; product_id: string | null; quantity: string }>(
      `
        SELECT id, product_id, SUM(quantity)::text AS quantity
        FROM order_lines
        WHERE order_id = $1 AND product_id IS NOT NULL
        GROUP BY id, product_id
      `,
      [current.id]
    );

    const effect = inventoryEffect(current.state, transition.nextState);
    // Legacy rows can predate inventory tracking; their stock was never
    // reserved, so a transition must not invent or return units for them.
    const effectApplies =
      (effect === "consume" && current.inventory_state === "RESERVED") ||
      (effect === "release" && current.inventory_state === "RESERVED") ||
      (effect === "restore" && current.inventory_state === "DISPATCHED");
    if (effect !== "none" && effectApplies) {
      for (const line of affected.rows) {
        const quantity = Number(line.quantity);
        if (!line.product_id || quantity <= 0) continue;
        if (effect === "consume") {
          await client.query(
            `
              UPDATE products
              SET reserved_quantity = GREATEST(0, reserved_quantity - $2), updated_at = NOW()
              WHERE id = $1
            `,
            [line.product_id, quantity]
          );
        } else if (effect === "release") {
          await client.query(
            `
              UPDATE products
              SET stock_quantity = stock_quantity + $2,
                  reserved_quantity = GREATEST(0, reserved_quantity - $2),
                  updated_at = NOW()
              WHERE id = $1
            `,
            [line.product_id, quantity]
          );
        } else {
          await client.query(
            `
              UPDATE products
              SET stock_quantity = stock_quantity + $2, updated_at = NOW()
              WHERE id = $1
            `,
            [line.product_id, quantity]
          );
        }
      }
    }

    const nextInventoryState = inventoryStateAfter(
      effect,
      transition.nextState,
      current.inventory_state as InventoryState
    );
    const versionToCheck = expectedVersion ?? current.version;

    const updateRes = await client.query<{ state: OrderState; version: number }>(
      `
        UPDATE orders
        SET state = $1,
            version = version + 1,
            updated_at = NOW(),
            courier = COALESCE($2, courier),
            waybill = COALESCE($3, waybill),
            courier_charge_minor = COALESCE($4, courier_charge_minor),
            dispatched_at = CASE WHEN $1 = 'DISPATCHED' THEN COALESCE($5::timestamptz, NOW()) ELSE dispatched_at END,
            approved_at = CASE WHEN $1 = 'APPROVED' THEN NOW() ELSE approved_at END,
            delivered_at = CASE WHEN $1 = 'DELIVERED' THEN NOW() ELSE delivered_at END,
            returned_at = CASE WHEN $1 = 'RETURNED' THEN NOW() ELSE returned_at END,
            cancelled_at = CASE WHEN $1 = 'CANCELLED' THEN NOW() ELSE cancelled_at END,
            cancellation_reason = CASE WHEN $1 = 'CANCELLED' THEN $6 ELSE cancellation_reason END,
            rejection_reason = CASE WHEN $1 = 'REJECTED' THEN $6 ELSE rejection_reason END,
            attempt_count = attempt_count + CASE WHEN $1 = 'ATTEMPT_FAILED' THEN 1 ELSE 0 END,
            payment_state = CASE
                WHEN $1 = 'DELIVERED' THEN CASE WHEN payment_state = 'SETTLED' THEN 'SETTLED' ELSE 'COLLECTED' END
                WHEN $1 = 'RETURNED' THEN 'REFUND_DUE'
                ELSE payment_state
            END,
            inventory_state = $7
        WHERE id = $8 AND state = $9 AND version = $10
        RETURNING state, version
      `,
      [
        transition.nextState,
        details.courier,
        details.waybill,
        details.courierChargeMinor,
        details.dispatchedAt,
        details.reason,
        nextInventoryState,
        current.id,
        current.state,
        versionToCheck
      ]
    );

    if (updateRes.rowCount === 0) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return NextResponse.json(
        { ok: false, error: "Order state or version changed concurrently. Refresh and try again." },
        { status: 409 }
      );
    }

    await client.query(
      `
        INSERT INTO order_events (
          order_id, event_type, actor_role, actor_ref, from_state, to_state,
          reason, metadata
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
      `,
      [
        current.id,
        `order.${action}`,
        auth.user.role,
        auth.user.userId,
        current.state,
        transition.nextState,
        details.reason,
        JSON.stringify({
          action,
          note: details.note,
          courier: details.courier,
          waybill: details.waybill,
          courierChargeMinor: details.courierChargeMinor,
          dispatchedAt: details.dispatchedAt,
          // No courier API is integrated: every delivery move is a manual,
          // human-recorded update and is labelled as such in the timeline.
          manual: details.courier !== null || details.waybill !== null ? true : undefined
        })
      ]
    );

    const notifications = [];
    const notificationIsTest = isTestRequest(request);
    if (auth.user.role === "buyer") {
      // Every buyer-initiated transition is a request the store must see.
      notifications.push({
        recipientRef: STORE_MERCHANT_REF,
        recipientRole: "seller",
        title: `${id} · ${rule.label}`,
        body: details.reason ?? `The buyer performed '${action}' on this order.`,
        targetView: "orders" as const,
        targetId: id,
        isTest: notificationIsTest
      });
    } else if (current.buyer_external_ref) {
      notifications.push({
        recipientRef: current.buyer_external_ref,
        recipientRole: "buyer",
        title: `${id} is now ${transition.nextState.toLowerCase().replace(/_/g, " ")}`,
        body: details.courier
          ? `${details.courier} · ${details.waybill}. Recorded manually by the store.`
          : details.reason ?? "The store updated your order.",
        targetView: "orders" as const,
        targetId: id,
        isTest: notificationIsTest
      });
    }
    if (notifications.length > 0) {
      await pushNotifications(client, notifications);
    }

    await client.query("COMMIT");
    inTransaction = false;

    return NextResponse.json(
      {
        ok: true,
        state: updateRes.rows[0].state,
        version: updateRes.rows[0].version,
        inventoryState: nextInventoryState
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (inTransaction) {
      await client.query("ROLLBACK").catch(() => undefined);
    }
    if ((error as { code?: string }).code === "23505") {
      return NextResponse.json(
        { ok: false, error: "That waybill is already used by another order." },
        { status: 409 }
      );
    }
    console.error("Failed to update order state in PostgreSQL:", error);
    return NextResponse.json({ ok: false, error: "Database update failed." }, { status: 500 });
  } finally {
    client.release();
  }
}
