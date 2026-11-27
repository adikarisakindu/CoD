import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { validateProductPayload } from "@/lib/catalog";
import { resolveManagedStoreId } from "@/lib/stores";

export const dynamic = "force-dynamic";

type ProductRow = {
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
};

function toSummary(row: ProductRow) {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        unitPriceMinor: Number(row.unit_price_minor),
        sku: row.sku,
        imageUrl: row.image_url,
        stockQuantity: row.stock_quantity,
        reservedQuantity: row.reserved_quantity,
        active: row.active,
        archived: row.archived_at !== null,
        createdAt: row.created_at
    };
}

/**
 * PATCH /api/products/[id]
 *
 * Two shapes are accepted:
 *  - `{ action: "archive" | "restore" }` toggles availability without deleting
 *    any history, and
 *  - a full product payload to edit name, price, SKU, stock and media.
 *
 * The UPDATE is scoped by store_id, so a merchant cannot modify another store's
 * product even with a valid id.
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
            ? ((body as { action: string }).action)
            : null;

    try {
        if (action === "archive" || action === "restore") {
            const res = await db.query<ProductRow>(
                `
          UPDATE products
          SET archived_at = CASE WHEN $3 = 'archive' THEN NOW() ELSE NULL END,
              active = CASE WHEN $3 = 'archive' THEN false ELSE true END,
              updated_at = NOW()
          WHERE id = $1 AND store_id = $2
          RETURNING id, name, description, unit_price_minor, sku, image_url,
                    stock_quantity, reserved_quantity, active, archived_at, created_at
        `,
                [id, storeId, action]
            );
            if (res.rows.length === 0) {
                return NextResponse.json({ ok: false, error: "Product not found in this store." }, { status: 404 });
            }
            return NextResponse.json(
                { ok: true, product: toSummary(res.rows[0]) },
                { headers: { "Cache-Control": "no-store" } }
            );
        }

        if (action !== null) {
            return NextResponse.json({ ok: false, error: `Unsupported product action '${action}'.` }, { status: 400 });
        }

        const validation = validateProductPayload(body);
        if (!validation.ok) {
            return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
        }
        const product = validation.data;

        const res = await db.query<ProductRow>(
            `
        UPDATE products
        SET name = $3,
            description = $4,
            unit_price_minor = $5,
            sku = $6,
            image_url = $7,
            stock_quantity = $8,
            active = $9,
            updated_at = NOW()
        WHERE id = $1 AND store_id = $2
        RETURNING id, name, description, unit_price_minor, sku, image_url,
                  stock_quantity, reserved_quantity, active, archived_at, created_at
      `,
            [
                id,
                storeId,
                product.name,
                product.description,
                product.unitPriceMinor,
                product.sku,
                product.imageUrl,
                product.stockQuantity,
                product.active
            ]
        );

        if (res.rows.length === 0) {
            return NextResponse.json({ ok: false, error: "Product not found in this store." }, { status: 404 });
        }

        return NextResponse.json(
            { ok: true, product: toSummary(res.rows[0]) },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if ((error as { code?: string }).code === "23505") {
            return NextResponse.json(
                { ok: false, error: "Another product in this store already uses that SKU." },
                { status: 409 }
            );
        }
        console.error("Failed to update product:", error);
        return NextResponse.json({ ok: false, error: "The product could not be updated." }, { status: 500 });
    }
}
