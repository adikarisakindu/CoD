import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/db-check
 * Administrative liveness probe. It returns aggregate counts only — never the
 * database name, role or connection details — and requires an admin session.
 */
export async function GET() {
  const auth = await requireSession(["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const result = await db.query<{
      orders: number;
      test_orders: number;
      payouts: number;
      cases: number;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM orders WHERE NOT is_test)::int AS orders,
        (SELECT COUNT(*) FROM orders WHERE is_test)::int AS test_orders,
        (SELECT COUNT(*) FROM payouts)::int AS payouts,
        (SELECT COUNT(*) FROM cases)::int AS cases
    `);

    return NextResponse.json(
      {
        ok: true,
        status: "connected",
        counts: result.rows[0]
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Database connectivity check failed", error);
    return NextResponse.json(
      {
        ok: false,
        error: "Database connectivity check failed. See the server log for details."
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
