import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { isTestRequest } from "@/lib/testMode";
import { validateProductPayload } from "@/lib/catalog";
import { resolveManagedStoreId } from "@/lib/stores";

export const dynamic = "force-dynamic";

/**
 * GET /api/products
 * Returns every product for the merchant's store, archived rows included so the
 * workspace can restore them. `reservedQuantity` explains why available stock
 * may be lower than what the merchant typed.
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
        const res = await db.query<{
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
        ORDER BY archived_at NULLS FIRST, created_at DESC
      `,
            [storeId, isTestRequest(request)]
        );

        return NextResponse.json(
            {
                ok: true,
                products: res.rows.map((row) => ({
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
                }))
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to load products:", error);
        return NextResponse.json(
            { ok: false, error: "Could not load products." },
            { status: 500, headers: { "Cache-Control": "no-store" } }
        );
    }
}

/** POST /api/products — create a product in the authenticated merchant's store. */
export async function POST(request: NextRequest) {
    const auth = await requireSession(["merchant"]);
    if (!auth.ok) return auth.response;

    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const validation = validateProductPayload(body);
    if (!validation.ok) {
        return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
    }

    const storeId = await resolveManagedStoreId(auth.user.userId);
    if (!storeId) {
        return NextResponse.json(
            { ok: false, error: "No store is linked to this merchant identity." },
            { status: 403 }
        );
    }

    const product = validation.data;
    try {
        const res = await db.query<{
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
        INSERT INTO products (
          store_id, name, description, unit_price_minor, sku, image_url,
          stock_quantity, active, is_test
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id, name, description, unit_price_minor, sku, image_url,
                  stock_quantity, reserved_quantity, active, archived_at, created_at
      `,
            [
                storeId,
                product.name,
                product.description,
                product.unitPriceMinor,
                product.sku,
                product.imageUrl,
                product.stockQuantity,
                product.active,
                isTestRequest(request)
            ]
        );

        const row = res.rows[0];
        return NextResponse.json(
            {
                ok: true,
                product: {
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
                }
            },
            { status: 201, headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if ((error as { code?: string }).code === "23505") {
            return NextResponse.json(
                { ok: false, error: "Another product in this store already uses that SKU." },
                { status: 409 }
            );
        }
        console.error("Failed to create product:", error);
        return NextResponse.json({ ok: false, error: "The product could not be saved." }, { status: 500 });
    }
}
