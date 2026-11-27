import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import type { NotificationItem } from "@/lib/domain";
import { isTestRequest } from "@/lib/testMode";

export const dynamic = "force-dynamic";

/** GET /api/notifications — the signed-in identity's own inbox, newest first. */
export async function GET(request: NextRequest) {
    const auth = await requireSession(["merchant", "finance", "buyer", "admin"]);
    if (!auth.ok) return auth.response;

    const includeTest = isTestRequest(request);
    // Notifications for the store are addressed to the seller identity, while
    // the merchant session role is "merchant"; both name the same inbox.
    const inboxRole = auth.user.role === "merchant" ? "seller" : auth.user.role;

    try {
        const res = await db.query<{
            id: string;
            title: string;
            body: string;
            target_view: "complaints" | "reviews" | "orders";
            target_id: string;
            read_at: string | null;
            created_at: string;
        }>(
            `
      SELECT id, title, body, target_view, target_id, read_at, created_at
      FROM notifications
      WHERE recipient_ref = $1 AND recipient_role = $2 AND (NOT is_test OR $3)
      ORDER BY created_at DESC
      LIMIT 30
      `,
            [auth.user.userId, inboxRole, includeTest]
        );

        const unread = await db.query<{ count: number }>(
            `
      SELECT count(*)::int AS count
      FROM notifications
      WHERE recipient_ref = $1 AND recipient_role = $2 AND read_at IS NULL AND (NOT is_test OR $3)
      `,
            [auth.user.userId, inboxRole, includeTest]
        );

        const notifications: NotificationItem[] = res.rows.map((row) => ({
            id: row.id,
            title: row.title,
            body: row.body,
            targetView: row.target_view,
            targetId: row.target_id,
            readAt: row.read_at,
            createdAt: row.created_at
        }));

        return NextResponse.json(
            { ok: true, notifications, unreadCount: Number(unread.rows[0]?.count ?? 0) },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to load notifications:", error);
        return NextResponse.json(
            { ok: false, error: "Database error while loading notifications." },
            { status: 500, headers: { "Cache-Control": "no-store" } }
        );
    }
}

/** PATCH /api/notifications — mark one notification or the whole inbox read. */
export async function PATCH(request: NextRequest) {
    const auth = await requireSession(["merchant", "finance", "buyer", "admin"]);
    if (!auth.ok) return auth.response;

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const body = (raw ?? {}) as { id?: unknown; markAll?: unknown };
    const markAll = body.markAll === true;
    const id = typeof body.id === "string" ? body.id : null;

    if (!markAll && !id) {
        return NextResponse.json(
            { ok: false, error: "Provide a notification id or set markAll." },
            { status: 400 }
        );
    }

    try {
        const includeTest = isTestRequest(request);
        if (markAll) {
            await db.query(
                "UPDATE notifications SET read_at = NOW() WHERE recipient_ref = $1 AND read_at IS NULL AND (NOT is_test OR $2)",
                [auth.user.userId, includeTest]
            );
        } else {
            await db.query(
                "UPDATE notifications SET read_at = NOW() WHERE id = $1 AND recipient_ref = $2",
                [id, auth.user.userId]
            );
        }

        const unread = await db.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM notifications WHERE recipient_ref = $1 AND read_at IS NULL AND (NOT is_test OR $2)",
            [auth.user.userId, includeTest]
        );

        return NextResponse.json(
            { ok: true, unreadCount: Number(unread.rows[0]?.count ?? 0) },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to update notifications:", error);
        return NextResponse.json(
            { ok: false, error: "The notification could not be updated." },
            { status: 500 }
        );
    }
}