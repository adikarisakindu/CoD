import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import type { PayoutStatus } from "@/lib/domain";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireSession(["merchant", "finance"]);
  if (!auth.ok) return auth.response;

  try {
    const res = await db.query<{
      display_reference: string;
      waybill: string;
      payout_ref: string;
      order_ref: string | null;
      gross_minor: string;
      deduction_minor: string;
      net_minor: string;
      expected_minor: string;
      status: PayoutStatus;
    }>(`
      SELECT
        p.display_reference,
        p.waybill,
        p.payout_ref,
        o.display_reference AS order_ref,
        p.gross_minor,
        p.deduction_minor,
        p.net_minor,
        p.expected_minor,
        p.status
      FROM payouts p
      LEFT JOIN orders o ON o.id = p.order_id
      ORDER BY p.created_at DESC;
    `);

    const payouts = res.rows.map((row) => ({
      id: row.display_reference,
      waybill: row.waybill,
      payoutRef: row.payout_ref,
      orderRef: row.order_ref,
      gross: Number(row.gross_minor) / 100,
      deduction: Number(row.deduction_minor) / 100,
      net: Number(row.net_minor) / 100,
      expected: Number(row.expected_minor) / 100,
      status: row.status
    }));

    return NextResponse.json(
      { ok: true, payouts },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Failed to fetch payouts from PostgreSQL:", error);
    return NextResponse.json(
      { ok: false, error: "Database error while retrieving payouts." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
