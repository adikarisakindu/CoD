import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  try {
    const res = await db.query<{
      token: string;
      store_name: string;
      store_slug: string;
      product_name: string;
      product_description: string;
      unit_price_minor: string;
      delivery_fee_minor: string;
      active: boolean;
      product_active: boolean;
      expires_at: string | null;
    }>(
      `
        SELECT
          cl.token,
          s.name AS store_name,
          s.slug AS store_slug,
          p.name AS product_name,
          p.description AS product_description,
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
      [token]
    );

    if (res.rows.length === 0) {
      return NextResponse.json(
        { ok: false, error: "Checkout link not found." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    const row = res.rows[0];
    const expired = row.expires_at ? new Date(row.expires_at).getTime() <= Date.now() : false;
    if (!row.active || !row.product_active || expired) {
      return NextResponse.json(
        {
          ok: false,
          expired: true,
          error: "This checkout link is no longer active or has expired."
        },
        { status: 410, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        link: {
          token: row.token,
          storeName: row.store_name,
          storeSlug: row.store_slug,
          productName: row.product_name,
          productDescription: row.product_description,
          unitPriceMinor: Number(row.unit_price_minor),
          deliveryFeeMinor: Number(row.delivery_fee_minor)
        }
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Failed to fetch checkout link:", error);
    return NextResponse.json(
      { ok: false, error: "Database error while loading checkout link." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
