import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isDemoMode, requireSession } from "@/lib/auth";
import {
  calculateOrderTotalsMinor,
  canPerformOrderAction,
  resolveOrderTransition,
  validateCreateOrderPayload,
  validateIdempotencyKey,
  validateVerificationCode,
  type OrderState
} from "@/lib/domain";

export const dynamic = "force-dynamic";

const DEFAULT_DELIVERY_FEE_MINOR = 25000;
/** Window used to catch a repeated submission that did not send a retry key. */
const DUPLICATE_WINDOW_SECONDS = 120;
/** Cookies/flags that mark automated runs, honoured only while demo mode is on. */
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

/**
 * GET /api/orders
 * Fetches orders from PostgreSQL scoped to the authenticated session role.
 * Rows created by automated test runs are never returned to an operator view.
 */
export async function GET() {
  const auth = await requireSession(["merchant", "finance", "buyer", "admin"]);
  if (!auth.ok) return auth.response;

  try {
    const params: string[] = [];
    let whereClause = "WHERE NOT o.is_test";
    if (auth.user.role === "buyer") {
      // Identity is bound to users.external_ref, never to a mutable display name.
      params.push(auth.user.userId);
      whereClause = "WHERE NOT o.is_test AND u.external_ref = $1";
    }

    const ordersQuery = await db.query(
      `
      SELECT
        o.id,
        o.display_reference,
        o.currency,
        o.total_minor,
        o.state,
        o.courier,
        o.waybill,
        o.version,
        o.confirmed_at,
        o.created_at,
        o.updated_at,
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
              'lineTotalMinor', ol.line_total_minor
            )
          ) FILTER (WHERE ol.id IS NOT NULL),
          '[]'
        ) AS items
      FROM orders o
      JOIN stores s ON o.store_id = s.id
      JOIN users u ON o.buyer_id = u.id
      LEFT JOIN order_address_snapshots snap ON snap.order_id = o.id
      LEFT JOIN order_lines ol ON ol.order_id = o.id
      ${whereClause}
      GROUP BY o.id, s.name, s.slug, u.display_name, u.phone,
               snap.recipient_name, snap.line1, snap.line2, snap.landmark,
               snap.city, snap.district, snap.postal_code, snap.phone
      ORDER BY o.created_at DESC;
      `,
      params
    );

    const formattedOrders = ordersQuery.rows.map((row) => {
      const itemsList = (row.items || []) as Array<{
        itemName: string;
        quantity: number;
        unitPriceMinor: number;
      }>;
      const primaryItem = itemsList.length > 0 ? itemsList[0].itemName : "Custom order";

      return {
        id: row.display_reference as string,
        dbId: row.id as string,
        buyer: (row.recipient_name || row.buyer_name) as string,
        phone: (row.delivery_phone || row.buyer_phone) as string,
        total: Number(row.total_minor) / 100,
        currency: row.currency as string,
        state: row.state as OrderState,
        courier: (row.courier as string | null) ?? null,
        waybill: (row.waybill as string | null) ?? null,
        version: Number(row.version),
        item:
          itemsList.length > 1
            ? `${primaryItem} (+${itemsList.length - 1} more)`
            : primaryItem,
        items: itemsList,
        address: {
          line1: row.line1 as string,
          line2: (row.line2 as string | null) ?? null,
          landmark: (row.landmark as string | null) ?? null,
          city: row.city as string,
          district: row.district as string,
          postalCode: (row.postal_code as string | null) ?? null
        },
        store: row.store_name as string,
        confirmedAt: row.confirmed_at as string,
        created: row.created_at as string,
        updated: formatRelativeTime(row.updated_at as string)
      };
    });

    return NextResponse.json(
      { ok: true, orders: formattedOrders },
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
 * Duplicate protection: the client sends an Idempotency-Key (also accepted as
 * `clientRequestId`). A transaction-scoped advisory lock plus a durable
 * `order_requests` row guarantee that a retry replays the original order
 * instead of creating a second one. Requests without a key are still checked
 * against a short window of identical submissions.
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
      // Serialize retries of the same key, then replay the stored response.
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
    const resolvedLines: Array<{ itemName: string; quantity: number; unitPriceMinor: number }> = [];
    let deliveryFeeMinor = DEFAULT_DELIVERY_FEE_MINOR;

    if (input.token) {
      const linkRes = await client.query<{
        store_id: string;
        store_name: string;
        product_name: string;
        unit_price_minor: string;
        delivery_fee_minor: string;
        active: boolean;
        product_active: boolean;
        expires_at: string | null;
      }>(
        `
          SELECT
            cl.store_id,
            s.name AS store_name,
            p.name AS product_name,
            cl.unit_price_minor,
            cl.delivery_fee_minor,
            cl.active,
            p.active AS product_active,
            cl.expires_at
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
          { ok: false, error: `Checkout link '${input.token}' was not found.` },
          { status: 404 }
        );
      }

      const link = linkRes.rows[0];
      const isExpired = link.expires_at ? new Date(link.expires_at).getTime() <= Date.now() : false;
      if (!link.active || !link.product_active || isExpired) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return NextResponse.json(
          { ok: false, error: "This checkout link is inactive or has expired." },
          { status: 410 }
        );
      }

      storeId = link.store_id;
      storeName = link.store_name;
      deliveryFeeMinor = Number(link.delivery_fee_minor);
      resolvedLines.push({
        itemName: link.product_name,
        quantity: input.quantity ?? 1,
        unitPriceMinor: Number(link.unit_price_minor)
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
        const prodRes = await client.query<{ name: string; unit_price_minor: string }>(
          `
            SELECT name, unit_price_minor
            FROM products
            WHERE store_id = $1 AND LOWER(name) = LOWER($2) AND active = true
            LIMIT 1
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

        resolvedLines.push({
          itemName: prodRes.rows[0].name,
          quantity: item.quantity,
          unitPriceMinor: Number(prodRes.rows[0].unit_price_minor)
        });
      }
    }

    const totals = calculateOrderTotalsMinor(resolvedLines, deliveryFeeMinor);

    if (!idempotencyKey) {
      // No retry key: refuse to create a second identical order moments later.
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

    const existingUser = await client.query<{ id: string }>(
      "SELECT id FROM users WHERE phone = $1 LIMIT 1",
      [input.buyerPhone]
    );

    let buyerId: string;
    if (existingUser.rows.length > 0) {
      buyerId = existingUser.rows[0].id;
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
          is_test
        )
        VALUES ($1, $2, $3, 'LKR', $4, 'CONFIRMED', NOW(), $5)
        RETURNING id, display_reference, state, version;
      `,
      [displayReference, storeId, buyerId, totals.totalMinor, isTest]
    );

    const orderId = orderRes.rows[0].id;

    for (const line of resolvedLines) {
      await client.query(
        `
          INSERT INTO order_lines (order_id, item_name, quantity, unit_price_minor)
          VALUES ($1, $2, $3, $4);
        `,
        [orderId, line.itemName, line.quantity, line.unitPriceMinor]
      );
    }

    await client.query(
      `
        INSERT INTO order_address_snapshots (
          order_id,
          recipient_name,
          line1,
          line2,
          landmark,
          city,
          district,
          postal_code,
          phone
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
 * Enforces role permissions, valid state transitions and optimistic locking.
 */
export async function PATCH(request: Request) {
  const auth = await requireSession(["merchant", "buyer"]);
  if (!auth.ok) return auth.response;

  let body: { action?: unknown; id?: unknown; version?: unknown };
  try {
    body = (await request.json()) as { action?: unknown; id?: unknown; version?: unknown };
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
    return NextResponse.json(
      { ok: false, error: "Version must be an integer." },
      { status: 400 }
    );
  }

  if (!canPerformOrderAction(auth.user.role, action)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          auth.user.role === "buyer" && action === "approve"
            ? "Only a merchant owner can approve confirmed orders."
            : `Role '${auth.user.role}' is not permitted to perform '${action}'.`
      },
      { status: 403 }
    );
  }

  try {
    const currentRes = await db.query<{
      id: string;
      state: OrderState;
      version: number;
      buyer_external_ref: string | null;
    }>(
      `
        SELECT o.id, o.state, o.version, u.external_ref AS buyer_external_ref
        FROM orders o
        JOIN users u ON u.id = o.buyer_id
        WHERE o.display_reference = $1
        LIMIT 1
      `,
      [id]
    );

    if (currentRes.rows.length === 0) {
      return NextResponse.json({ ok: false, error: `Order '${id}' not found.` }, { status: 404 });
    }

    const current = currentRes.rows[0];
    if (auth.user.role === "buyer" && current.buyer_external_ref !== auth.user.userId) {
      return NextResponse.json(
        { ok: false, error: "Buyers can only update their own orders." },
        { status: 403 }
      );
    }

    const transition = resolveOrderTransition(current.state, action);
    if (!transition.ok) {
      return NextResponse.json(
        { ok: false, error: transition.error },
        { status: transition.status }
      );
    }

    const versionToCheck = expectedVersion ?? current.version;
    const updateRes = await db.query<{ state: OrderState; version: number }>(
      `
        UPDATE orders
        SET state = $1, version = version + 1, updated_at = NOW()
        WHERE display_reference = $2 AND state = $3 AND version = $4
        RETURNING state, version
      `,
      [transition.nextState, id, current.state, versionToCheck]
    );

    if (updateRes.rowCount === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "Order state or version changed concurrently. Refresh and try again."
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        state: updateRes.rows[0].state,
        version: updateRes.rows[0].version
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Failed to update order state in PostgreSQL:", error);
    return NextResponse.json({ ok: false, error: "Database update failed." }, { status: 500 });
  }
}