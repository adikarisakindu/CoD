import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { isTestRequest } from "@/lib/testMode";
import { resolveManagedStoreId } from "@/lib/stores";

export const dynamic = "force-dynamic";

/**
 * GET /api/catalog
 * The merchant's catalogue: products (archived included) and every checkout
 * link with its usage and the number of confirmed orders it generated.
 */
export async function GET(request: NextRequest) {
  const auth = await requireSession(["merchant"]);
  if (!auth.ok) return auth.response;

  const storeId = await resolveManagedStoreId(auth.user.userId);
  if (!storeId) {
    return NextResponse.json(
      { ok: false, error: "No store is linked to this merchant identity." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    // Operator rows stay visible; a test run also sees its own isolated rows.
    const includeTest = isTestRequest(request);
    const [productsRes, linksRes] = await Promise.all([
      db.query<{
        id: string;
        name: string;
        description: string;
        unit_price_minor: string;
        sku: string | null;
        image_url: string | null;
        stock_quantity: number;
        reserved_quantity: number;
        active: boolean;
        archived_at: string | null;
        created_at: string;
      }>(
        `
          SELECT id, name, description, unit_price_minor, sku, image_url,
                 stock_quantity, reserved_quantity, active, archived_at, created_at
          FROM products
          WHERE store_id = $1 AND (NOT is_test OR $2)
          ORDER BY archived_at NULLS FIRST, created_at ASC
        `,
        [storeId, includeTest]
      ),
      db.query<{
        id: string;
        token: string;
        store_name: string;
        store_slug: string;
        product_id: string;
        product_name: string;
        product_description: string;
        product_sku: string | null;
        unit_price_minor: string;
        delivery_fee_minor: string;
        quantity: number;
        max_uses: number | null;
        used_count: number;
        single_use: boolean;
        customer_label: string | null;
        note: string | null;
        active: boolean;
        expires_at: string | null;
        created_at: string;
        order_count: string;
      }>(
        `
          SELECT
            cl.id,
            cl.token,
            s.name AS store_name,
            s.slug AS store_slug,
            cl.product_id,
            p.name AS product_name,
            p.description AS product_description,
            p.sku AS product_sku,
            cl.unit_price_minor,
            cl.delivery_fee_minor,
            cl.quantity,
            cl.max_uses,
            cl.used_count,
            cl.single_use,
            cl.customer_label,
            cl.note,
            cl.active,
            cl.expires_at,
            cl.created_at,
            (
              SELECT COUNT(*) FROM orders o
              WHERE o.checkout_link_id = cl.id AND (NOT o.is_test OR $2)
            ) AS order_count
          FROM checkout_links cl
          JOIN stores s ON s.id = cl.store_id
          JOIN products p ON p.id = cl.product_id
          WHERE cl.store_id = $1 AND (NOT cl.is_test OR $2)
          ORDER BY cl.created_at DESC
        `,
        [storeId, includeTest]
      )
    ]);

    return NextResponse.json(
      {
        ok: true,
        products: productsRes.rows.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          unitPriceMinor: Number(p.unit_price_minor),
          sku: p.sku,
          imageUrl: p.image_url,
          stockQuantity: p.stock_quantity,
          reservedQuantity: p.reserved_quantity,
          active: p.active,
          archived: p.archived_at !== null,
          createdAt: p.created_at
        })),
        links: linksRes.rows.map((l) => {
          const expired = l.expires_at ? new Date(l.expires_at).getTime() <= Date.now() : false;
          const exhausted = l.max_uses !== null && l.used_count >= l.max_uses;
          return {
            id: l.id,
            token: l.token,
            storeName: l.store_name,
            storeSlug: l.store_slug,
            productId: l.product_id,
            productName: l.product_name,
            productDescription: l.product_description,
            productSku: l.product_sku,
            unitPriceMinor: Number(l.unit_price_minor),
            deliveryFeeMinor: Number(l.delivery_fee_minor),
            quantity: l.quantity,
            maxUses: l.max_uses,
            usedCount: l.used_count,
            singleUse: l.single_use,
            customerLabel: l.customer_label,
            note: l.note,
            active: l.active,
            expiresAt: l.expires_at,
            expired,
            exhausted,
            orderCount: Number(l.order_count),
            createdAt: l.created_at
          };
        })
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Failed to fetch catalog from PostgreSQL:", error);
    return NextResponse.json(
      { ok: false, error: "Database error while retrieving catalog." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
