import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { isTestRequest } from "@/lib/testMode";
import { generateCheckoutToken, validateCheckoutLinkPayload } from "@/lib/catalog";
import { resolveManagedStoreId } from "@/lib/stores";

export const dynamic = "force-dynamic";

/**
 * POST /api/checkout-links
 *
 * Creates a priced, short-lived bearer link for one product. The token carries
 * 144 bits of entropy; price, quantity, delivery fee, usage limit and expiry are
 * stored server-side and are re-checked when the buyer confirms.
 */
export async function POST(request: NextRequest) {
    const auth = await requireSession(["merchant"]);
    if (!auth.ok) return auth.response;

    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const validation = validateCheckoutLinkPayload(body);
    if (!validation.ok) {
        return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
    }
    const link = validation.data;

    const storeId = await resolveManagedStoreId(auth.user.userId);
    if (!storeId) {
        return NextResponse.json(
            { ok: false, error: "No store is linked to this merchant identity." },
            { status: 403 }
        );
    }

    try {
        // The product must belong to the same store; this is the cross-store guard.
        const productRes = await db.query<{
            id: string;
            name: string;
            unit_price_minor: string;
            active: boolean;
            archived_at: string | null;
        }>(
            `
        SELECT id, name, unit_price_minor, active, archived_at
        FROM products
        WHERE id = $1 AND store_id = $2
        LIMIT 1
      `,
            [link.productId, storeId]
        );

        if (productRes.rows.length === 0) {
            return NextResponse.json(
                { ok: false, error: "Product not found in this store." },
                { status: 404 }
            );
        }
        const product = productRes.rows[0];
        if (product.archived_at !== null || !product.active) {
            return NextResponse.json(
                { ok: false, error: "Restore and activate the product before creating a checkout link." },
                { status: 409 }
            );
        }

        const token = generateCheckoutToken();
        const maxUses = link.singleUse ? 1 : link.maxUses;

        const res = await db.query<{
            id: string;
            token: string;
            product_id: string;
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
        }>(
            `
        INSERT INTO checkout_links (
          token, store_id, product_id, unit_price_minor, delivery_fee_minor,
          active, expires_at, quantity, max_uses, single_use, customer_label,
          note, is_test
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING id, token, product_id, unit_price_minor, delivery_fee_minor,
                  quantity, max_uses, used_count, single_use, customer_label,
                  note, active, expires_at, created_at
      `,
            [
                token,
                storeId,
                link.productId,
                link.unitPriceMinor,
                link.deliveryFeeMinor,
                link.active,
                link.expiresAt,
                link.quantity,
                maxUses,
                link.singleUse,
                link.customerLabel,
                link.note,
                isTestRequest(request)
            ]
        );

        const row = res.rows[0];
        return NextResponse.json(
            {
                ok: true,
                link: {
                    id: row.id,
                    token: row.token,
                    productId: row.product_id,
                    productName: product.name,
                    unitPriceMinor: Number(row.unit_price_minor),
                    deliveryFeeMinor: Number(row.delivery_fee_minor),
                    quantity: row.quantity,
                    maxUses: row.max_uses,
                    usedCount: row.used_count,
                    singleUse: row.single_use,
                    customerLabel: row.customer_label,
                    note: row.note,
                    active: row.active,
                    expiresAt: row.expires_at,
                    expired: false,
                    exhausted: false,
                    orderCount: 0,
                    createdAt: row.created_at
                }
            },
            { status: 201, headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to create checkout link:", error);
        return NextResponse.json(
            { ok: false, error: "The checkout link could not be created." },
            { status: 500 }
        );
    }
}
