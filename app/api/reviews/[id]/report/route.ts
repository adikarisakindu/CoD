import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { validateReport } from "@/lib/reviews";
import { ADMIN_REF, DEMO_STORE_SLUG, pushNotifications } from "@/lib/notify";
import { isTestRequest } from "@/lib/testMode";

export const dynamic = "force-dynamic";

/**
 * POST /api/reviews/[id]/report
 * Only a party to the reviewed transaction can report it, and never the author
 * of the review. A report notifies the moderation queue but never changes what
 * the public sees by itself.
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["buyer", "merchant"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const isTest = isTestRequest(request);

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const validation = validateReport(raw);
    if (!validation.ok) {
        return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
    }

    try {
        const reviewRes = await db.query<{
            id: string;
            order_id: string;
            order_ref: string;
            state: string;
            reviewer_ref: string;
            buyer_ref: string | null;
            store_slug: string;
            is_test: boolean;
        }>(
            `
      SELECT
        r.id, r.order_id, o.display_reference AS order_ref, r.state, r.reviewer_ref,
        u.external_ref AS buyer_ref, s.slug AS store_slug, r.is_test
      FROM reviews r
      JOIN orders o ON o.id = r.order_id
      JOIN users u ON u.id = o.buyer_id
      JOIN stores s ON s.id = o.store_id
      WHERE r.id = $1
      LIMIT 1
      `,
            [id]
        );

        if (reviewRes.rows.length === 0) {
            return NextResponse.json({ ok: false, error: "Review not found." }, { status: 404 });
        }
        const review = reviewRes.rows[0];

        const isParty =
            auth.user.role === "buyer"
                ? review.buyer_ref === auth.user.userId
                : review.store_slug === DEMO_STORE_SLUG;
        if (!isParty) {
            return NextResponse.json(
                { ok: false, error: "Only a party to this transaction can report the review." },
                { status: 403 }
            );
        }
        if (review.reviewer_ref === auth.user.userId) {
            return NextResponse.json(
                { ok: false, error: "You cannot report your own review. Use an appeal instead." },
                { status: 409 }
            );
        }
        if (review.state !== "PUBLISHED") {
            return NextResponse.json(
                { ok: false, error: "Only a published review can be reported." },
                { status: 409 }
            );
        }

        const insertRes = await db.query<{ id: string }>(
            `
      INSERT INTO review_reports (review_id, reporter_role, reporter_ref, reason, detail, is_test)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id
      `,
            [
                review.id,
                auth.user.role === "buyer" ? "buyer" : "seller",
                auth.user.userId,
                validation.reason,
                validation.detail,
                isTest || Boolean(review.is_test)
            ]
        );

        await db.query(
            "INSERT INTO review_events (review_id, event_type, actor_ref, note, is_test) VALUES ($1, 'review.reported', $2, $3, $4)",
            [review.id, auth.user.userId, `${validation.reason}${validation.detail ? `: ${validation.detail}` : ""}`, isTest || Boolean(review.is_test)]
        );

        await pushNotifications(db, [
            {
                recipientRef: ADMIN_REF,
                recipientRole: "admin",
                title: "Review reported",
                body: `A review on ${review.order_ref} was reported and needs moderation.`,
                targetView: "reviews",
                targetId: review.order_ref,
                isTest: isTest || Boolean(review.is_test)
            }
        ]);

        return NextResponse.json({ ok: true, reportId: insertRes.rows[0].id }, { status: 201 });
    } catch (error) {
        if ((error as { code?: string })?.code === "23505") {
            return NextResponse.json(
                { ok: false, error: "You have already reported this review." },
                { status: 409 }
            );
        }
        console.error("Failed to report review:", error);
        return NextResponse.json({ ok: false, error: "The report could not be saved." }, { status: 500 });
    }
}