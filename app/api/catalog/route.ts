import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireSession(["merchant"]);
  if (!auth.ok) return auth.response;

  try {
    const [productsRes, linksRes] = await Promise.all([
      db.query<{
        id: string;
        name: string;
        description: string;
        unit_price_minor: string;
        active: boolean;
      }>(
        `
          SELECT id, name, description, unit_price_minor, active
          FROM products
          ORDER BY created_at ASC;
        `
      ),
      db.query<{
        id: string;
        token: string;
        store_name: string;
        store_slug: string;
        product_name: string;
        product_description: string;
        unit_price_minor: string;
        delivery_fee_minor: string;
        active: boolean;
        expires_at: string | null;
      }>(
        `
          SELECT
            cl.id,
            cl.token,
            s.name AS store_name,
            s.slug AS store_slug,
            p.name AS product_name,
            p.description AS product_description,
            cl.unit_price_minor,
            cl.delivery_fee_minor,
            cl.active,
            cl.expires_at
          FROM checkout_links cl
          JOIN stores s ON s.id = cl.store_id
          JOIN products p ON p.id = cl.product_id
          ORDER BY cl.created_at ASC;
        `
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
          active: p.active
        })),
        links: linksRes.rows.map((l) => {
          const expired = l.expires_at ? new Date(l.expires_at).getTime() <= Date.now() : false;
          return {
            id: l.id,
            token: l.token,
            storeName: l.store_name,
            storeSlug: l.store_slug,
            productName: l.product_name,
            productDescription: l.product_description,
            unitPriceMinor: Number(l.unit_price_minor),
            deliveryFeeMinor: Number(l.delivery_fee_minor),
            active: l.active,
            expiresAt: l.expires_at,
            expired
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
