import { NextRequest, NextResponse } from "next/server";
import { isDemoMode } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const TEST_COOKIE_NAME = "cod_test";

/**
 * POST /api/test-mode
 * Marks the current browser profile as an automated run. While the cookie is
 * present, orders created through checkout are flagged `is_test` and are
 * excluded from every operator view. The switch is demo-only; a production
 * deployment cannot opt into writing test rows.
 */
export async function POST(request: NextRequest) {
    if (!isDemoMode()) {
        return NextResponse.json(
            { ok: false, error: "Test mode is not available in this environment." },
            { status: 403, headers: { "Cache-Control": "no-store" } }
        );
    }

    let enabled = true;
    try {
        const body = (await request.json()) as { enabled?: unknown };
        if (typeof body.enabled === "boolean") enabled = body.enabled;
    } catch {
        // An empty body means "enable".
    }

    const response = NextResponse.json(
        { ok: true, testMode: enabled },
        { headers: { "Cache-Control": "no-store" } }
    );
    response.cookies.set({
        name: TEST_COOKIE_NAME,
        value: enabled ? "1" : "",
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: enabled ? 60 * 60 : 0
    });
    return response;
}

export async function GET(request: NextRequest) {
    return NextResponse.json(
        {
            ok: true,
            testMode: isDemoMode() && request.cookies.get(TEST_COOKIE_NAME)?.value === "1"
        },
        { headers: { "Cache-Control": "no-store" } }
    );
}
