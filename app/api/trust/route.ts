import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { loadBuyerReliability, loadSellerReliability } from "@/lib/trustData";

export const dynamic = "force-dynamic";

/**
 * GET /api/trust
 * Merchant and administrator only. Returns the store's seller reliability plus
 * the private, store-scoped buyer reliability list. Unresolved complaints are
 * reported as excluded, never as a penalty.
 */
export async function GET() {
    const auth = await requireSession(["merchant", "admin"]);
    if (!auth.ok) return auth.response;

    try {
        const [seller, buyers] = await Promise.all([
            loadSellerReliability(db),
            loadBuyerReliability(db)
        ]);

        return NextResponse.json(
            { ok: true, seller, buyers },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to load trust summary:", error);
        return NextResponse.json(
            { ok: false, error: "Database error while loading trust data." },
            { status: 500, headers: { "Cache-Control": "no-store" } }
        );
    }
}