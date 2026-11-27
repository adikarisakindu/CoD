import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { validateReviewAppeal } from "@/lib/reviews";
import { ADMIN_REF, pushNotifications } from "@/lib/notify";

export const dynamic = "force-dynamic";

/**
 * POST /api/reviews/[id]/appeal
 * The author of a hidden or removed review can ask for a fresh moderation
 * decision. One appeal per review; the review stays hidden while it waits.
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["buyer", "merchant"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const validation = validateReviewAppeal(raw);
    if (!validation.ok) {
        return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
    }

    try {
        const reviewRes = await db.query<{
            id: string;
            order_ref: string;
            state: string;
            reviewer_ref: string;
            is_test: boolean;
        }>(
            `
      SELECT r.id, o.display_reference AS order_ref, r.state, r.reviewer_ref, r.is_test
      FROM reviews r
      JOIN orders o ON o.id = r.order_id
      WHERE r.id = $1
      LIMIT 1
      `,
            [id]
        );

        if (reviewRes.rows.length === 0) {
            return NextResponse.json({ ok: false, error: "Review not found." }, { status: 404 });
        }
        const review = reviewRes.rows[0];
        if (review.reviewer_ref !== auth.user.userId) {
            return NextResponse.json(
                { ok: false, error: "Only the author can appeal this moderation decision." },
                { status: 403 }
            );
        }
        if (review.state !== "HIDDEN" && review.state !== "REMOVED") {
            return NextResponse.json(
                { ok: false, error: "Only a hidden or removed review can be appealed." },
                { status: 409 }
            );
        }

        const insertRes = await db.query<{ id: string }>(
            `
      INSERT INTO review_appeals (review_id, appellant_ref, reason)
      VALUES ($1, $2, $3)
      RETURNING id
      `,
            [review.id, auth.user.userId, validation.reason]
        );

        await db.query(
            "INSERT INTO review_events (review_id, event_type, actor_ref, note) VALUES ($1, 'review.appealed', $2, $3)",
            [review.id, auth.user.userId, validation.reason]
        );

        await pushNotifications(db, [
            {
                recipientRef: ADMIN_REF,
                recipientRole: "admin",
                title: "Review moderation appealed",
                body: `The author appealed the moderation decision on ${review.order_ref}.`,
                targetView: "reviews",
                targetId: review.order_ref,
                isTest: Boolean(review.is_test)
            }
        ]);

        return NextResponse.json({ ok: true, appealId: insertRes.rows[0].id }, { status: 201 });
    } catch (error) {
        if ((error as { code?: string })?.code === "23505") {
            return NextResponse.json(
                { ok: false, error: "An appeal has already been filed for this review." },
                { status: 409 }
            );
        }
        console.error("Failed to appeal review moderation:", error);
        return NextResponse.json({ ok: false, error: "The appeal could not be saved." }, { status: 500 });
    }
}