import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { pushNotifications } from "@/lib/notify";
import { isTestRequest } from "@/lib/testMode";

export const dynamic = "force-dynamic";

const ACTIONS = [
    "HIDE",
    "RESTORE",
    "REMOVE",
    "UPHOLD_REPORT",
    "DISMISS_REPORT",
    "GRANT_APPEAL",
    "UPHOLD_APPEAL"
] as const;

type ModerationAction = (typeof ACTIONS)[number];

function reviewStateFor(action: ModerationAction): "PUBLISHED" | "HIDDEN" | "REMOVED" | null {
    switch (action) {
        case "HIDE":
        case "UPHOLD_REPORT":
            return "HIDDEN";
        case "RESTORE":
        case "GRANT_APPEAL":
            return "PUBLISHED";
        case "REMOVE":
        case "UPHOLD_APPEAL":
            return "REMOVED";
        default:
            return null;
    }
}

/**
 * PATCH /api/reviews/[id]/moderate
 * Human moderation only. The API never decides on its own that a review is
 * abusive or false; an administrator records the action and the reasoning, and
 * every step is written to the review's audit trail.
 */
export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["admin"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const isTest = isTestRequest(request);

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const body = (raw ?? {}) as {
        action?: unknown;
        note?: unknown;
        reportId?: unknown;
    };
    const action = ACTIONS.includes(body.action as ModerationAction)
        ? (body.action as ModerationAction)
        : null;
    if (!action) {
        return NextResponse.json({ ok: false, error: "Choose a valid moderation action." }, { status: 400 });
    }
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length < 10 || note.length > 1000) {
        return NextResponse.json(
            { ok: false, error: "Record a moderation note of 10 to 1000 characters." },
            { status: 400 }
        );
    }
    const needsReport = action === "UPHOLD_REPORT" || action === "DISMISS_REPORT";
    const reportId = typeof body.reportId === "string" ? body.reportId : null;
    if (needsReport && !reportId) {
        return NextResponse.json({ ok: false, error: "Select the report to decide." }, { status: 400 });
    }

    const client = await db.connect();
    let inTransaction = false;
    try {
        await client.query("BEGIN");
        inTransaction = true;

        const reviewRes = await client.query<{
            id: string;
            order_ref: string;
            state: string;
            reviewer_ref: string;
            reviewer_role: "buyer" | "seller";
            is_test: boolean;
        }>(
            `
      SELECT r.id, o.display_reference AS order_ref, r.state, r.reviewer_ref, r.reviewer_role, r.is_test
      FROM reviews r
      JOIN orders o ON o.id = r.order_id
      WHERE r.id = $1
      LIMIT 1
      `,
            [id]
        );
        if (reviewRes.rows.length === 0) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json({ ok: false, error: "Review not found." }, { status: 404 });
        }
        const review = reviewRes.rows[0];

        if (needsReport && reportId) {
            const reportRes = await client.query(
                "SELECT id FROM review_reports WHERE id = $1 AND review_id = $2 LIMIT 1",
                [reportId, review.id]
            );
            if (reportRes.rows.length === 0) {
                await client.query("ROLLBACK");
                inTransaction = false;
                return NextResponse.json({ ok: false, error: "That report does not belong to this review." }, { status: 404 });
            }
            await client.query(
                `
        UPDATE review_reports
        SET state = $1, resolved_by = $2, resolution_note = $3, resolved_at = NOW()
        WHERE id = $4
        `,
                [action === "UPHOLD_REPORT" ? "UPHELD" : "DISMISSED", auth.user.userId, note, reportId]
            );
        }

        if (action === "GRANT_APPEAL" || action === "UPHOLD_APPEAL") {
            const appealRes = await client.query(
                "SELECT id FROM review_appeals WHERE review_id = $1 AND state = 'OPEN' LIMIT 1",
                [review.id]
            );
            if (appealRes.rows.length === 0) {
                await client.query("ROLLBACK");
                inTransaction = false;
                return NextResponse.json({ ok: false, error: "There is no open appeal on this review." }, { status: 409 });
            }
            await client.query(
                `
        UPDATE review_appeals
        SET state = $1, decided_by = $2, decision_note = $3, decided_at = NOW()
        WHERE id = $4
        `,
                [
                    action === "GRANT_APPEAL" ? "GRANTED" : "UPHELD",
                    auth.user.userId,
                    note,
                    appealRes.rows[0].id
                ]
            );
        }

        const nextState = reviewStateFor(action);
        if (nextState) {
            await client.query(
                `
        UPDATE reviews
        SET
          state = $1,
          published_at = CASE WHEN $1 = 'PUBLISHED' THEN COALESCE(published_at, NOW()) ELSE published_at END,
          updated_at = NOW()
        WHERE id = $2
        `,
                [nextState, review.id]
            );
        }

        await client.query(
            "INSERT INTO review_events (review_id, event_type, actor_ref, note, is_test) VALUES ($1, $2, $3, $4, $5)",
            [review.id, `moderation.${action.toLowerCase()}`, auth.user.userId, note, isTest || Boolean(review.is_test)]
        );

        if (review.reviewer_ref) {
            await pushNotifications(client, [
                {
                    recipientRef: review.reviewer_ref,
                    recipientRole: review.reviewer_role,
                    title: "Review moderation updated",
                    body: `A moderation decision was recorded for your review on ${review.order_ref}.`,
                    targetView: "reviews",
                    targetId: review.order_ref,
                    isTest: isTest || Boolean(review.is_test)
                }
            ]);
        }

        await client.query("COMMIT");
        inTransaction = false;

        return NextResponse.json(
            { ok: true, state: nextState ?? review.state },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        console.error("Failed to moderate review:", error);
        return NextResponse.json(
            { ok: false, error: "The moderation decision could not be saved." },
            { status: 500 }
        );
    } finally {
        client.release();
    }
}