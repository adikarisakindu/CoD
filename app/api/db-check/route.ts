import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = await db.query<{
      database_name: string;
      database_user: string;
      order_count: string;
    }>(`
      SELECT
        current_database() AS database_name,
        current_user AS database_user,
        (SELECT COUNT(*)::text FROM public.orders) AS order_count
    `);

    return NextResponse.json({
      ok: true,
      database: result.rows[0]
    }, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    console.error("Database connectivity check failed", error);
    return NextResponse.json({
      ok: false,
      error: "Database connectivity check failed. See the server log for details."
    }, {
      status: 503,
      headers: { "Cache-Control": "no-store" }
    });
  }
}
