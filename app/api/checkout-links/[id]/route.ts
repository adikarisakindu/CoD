import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { validateCheckoutLinkPayload } from "@/lib/catalog";
import { resolveManagedStoreId } from "@/lib/stores";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/checkout-links/[id]
 *
 * Activate or deactivate a link, or edit its price, quantity, delivery fee,
 * usage limit and expiry. Orders already confirmed through the link keep their
 * stored price snapshot; only future checkouts see the new terms.
 */
export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["merchant"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const storeId = await resolveManagedStoreId(auth.user.userId);
    if (!storeId) {
        return NextResponse.json(
            { ok: false, error: "No store is linked to this merchant identity." },
            { status: 403 }
        );
    }

    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const action =
        body && typeof body === "object" && typeof (body as { action?: unknown }).action === "string"
            ? (body as { action: string }).action
            : null;

    try {
        if (action === "activate" || action === "deactivate") {
            const res = await db.query<{ id: string; active: boolean }>(
                `
          UPDATE checkout_links
          SET active = $3, updated_at = NOW()
          WHERE id = $1 AND store_id = $2
          RETURNING id, active
        `,
                [id, storeId, action === "activate"]
            );
            if (res.rows.length === 0) {
                return NextResponse.json(
                    { ok: false, error: "Checkout link not found in this store." },
                    { status: 404 }
                );
            }
            return NextResponse.json(
                { ok: true, link: { id: res.rows[0].id, active: res.rows[0].active } },
                { headers: { "Cache-Control": "no-store" } }
            );
        }

        if (action !== null) {
            return NextResponse.json(
                { ok: false, error: `Unsupported checkout link action '${action}'.` },
                { status: 400 }
            );
        }

        const validation = validateCheckoutLinkPayload(body);
        if (!validation.ok) {
            return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
        }
        const link = validation.data;

        const productRes = await db.query<{ exists: boolean }>(
            "SELECT EXISTS (SELECT 1 FROM products WHERE id = $1 AND store_id = $2) AS exists",
            [link.productId, storeId]
        );
        if (!productRes.rows[0]?.exists) {
            return NextResponse.json(
                { ok: false, error: "Product not found in this store." },
                { status: 404 }
            );
        }

        const res = await db.query<{ id: string; token: string }>(
            `
        UPDATE checkout_links
        SET product_id = $3,
            unit_price_minor = $4,
            delivery_fee_minor = $5,
            quantity = $6,
            max_uses = $7,
            single_use = $8,
            customer_label = $9,
            note = $10,
            expires_at = $11,
            active = $12,
            updated_at = NOW()
        WHERE id = $1 AND store_id = $2 AND used_count <= COALESCE($7, used_count)
        RETURNING id, token
      `,
            [
                id,
                storeId,
                link.productId,
                link.unitPriceMinor,
                link.deliveryFeeMinor,
                link.quantity,
                link.singleUse ? 1 : link.maxUses,
                link.singleUse,
                link.customerLabel,
                link.note,
                link.expiresAt,
                link.active
            ]
        );

        if (res.rows.length === 0) {
            return NextResponse.json(
                {
                    ok: false,
                    error: "Link not found, or the new usage limit is below orders already placed."
                },
                { status: 409 }
            );
        }

        return NextResponse.json(
            { ok: true, link: { id: res.rows[0].id, token: res.rows[0].token } },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to update checkout link:", error);
        return NextResponse.json(
            { ok: false, error: "The checkout link could not be updated." },
            { status: 500 }
        );
    }
}
