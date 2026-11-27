import { db } from "@/lib/db";
import { CheckoutClient, type CheckoutLinkProps } from "@/components/CheckoutClient";

export const dynamic = "force-dynamic";

export default async function CheckoutPage({
  params
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  let link: CheckoutLinkProps | null = null;
  let errorStatus: { code: number; message: string } | null = null;

  try {
    const res = await db.query<{
      token: string;
      store_name: string;
      product_name: string;
      product_description: string;
      unit_price_minor: string;
      delivery_fee_minor: string;
      quantity: number;
      single_use: boolean;
      customer_label: string | null;
      max_uses: number | null;
      used_count: number;
      stock_quantity: number;
      active: boolean;
      product_active: boolean;
      archived_at: string | null;
      expires_at: string | null;
    }>(
      `
        SELECT
          cl.token,
          s.name AS store_name,
          p.name AS product_name,
          p.description AS product_description,
          cl.unit_price_minor,
          cl.delivery_fee_minor,
          cl.quantity,
          cl.single_use,
          cl.customer_label,
          cl.max_uses,
          cl.used_count,
          p.stock_quantity,
          cl.active,
          p.active AS product_active,
          p.archived_at,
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
      errorStatus = {
        code: 404,
        message: `No checkout link matches token '${token}'.`
      };
    } else {
      const row = res.rows[0];
      const expired = row.expires_at ? new Date(row.expires_at).getTime() <= Date.now() : false;
      const exhausted = row.max_uses !== null && row.used_count >= row.max_uses;
      if (!row.active || !row.product_active || row.archived_at !== null || expired || exhausted) {
        errorStatus = {
          code: 410,
          message: exhausted
            ? "This checkout link has already been used for its full allowance."
            : "This checkout link has expired or was deactivated by the seller."
        };
      } else if (row.stock_quantity <= 0) {
        errorStatus = {
          code: 410,
          message: "This product is out of stock. Ask the store for a fresh link."
        };
      } else {
        link = {
          token: row.token,
          storeName: row.store_name,
          productName: row.product_name,
          productDescription: row.product_description,
          unitPriceMinor: Number(row.unit_price_minor),
          deliveryFeeMinor: Number(row.delivery_fee_minor),
          quantity: row.quantity,
          fixedQuantity: row.single_use || row.customer_label !== null,
          maxQuantity: Math.min(20, row.stock_quantity),
          customerLabel: row.customer_label
        };
      }
    }
  } catch (error) {
    console.error("Failed to load checkout link:", error);
    errorStatus = {
      code: 500,
      message: "Could not load checkout details from the database."
    };
  }

  return <CheckoutClient link={link} errorStatus={errorStatus} />;
}
