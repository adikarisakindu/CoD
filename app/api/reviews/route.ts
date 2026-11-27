import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
    REVIEW_SELECT,
    loadPrivateOrderValues,
    mapReview,
    nextReleaseAt,
    releaseDueReviews,
    trustReviewFromRow,
    type ReviewRow
} from "@/lib/reviewData";
import {
    directionForParty,
    publicDisplayName,
    validateReviewDraft
} from "@/lib/reviews";
import {
    summarizeRatings,
    categoryAverages
} from "@/lib/trust";
import type {
    ReviewAppealItem,
    ReviewData,
    ReviewQueueItem,
    ReviewReportItem
} from "@/lib/domain";
import { loadBuyerReliability } from "@/lib/trustData";
import {
    ADMIN_REF,
    DEMO_STORE_SLUG,
    STORE_MERCHANT_REF,
    pushNotifications
} from "@/lib/notify";
import { isTestRequest } from "@/lib/testMode";

export const dynamic = "force-dynamic";

async function loadModeration(): Promise<{
    reports: ReviewReportItem[];
    appeals: ReviewAppealItem[];
}> {
    const reportRes = await db.query<{
        id: string;
        review_id: string;
        reason: string;
        detail: string | null;
        state: "OPEN" | "DISMISSED" | "UPHELD";
        created_at: string;
        body: string;
        review_state: ReviewRow["state"];
        order_ref: string;
        direction: ReviewRow["direction"];
        buyer_name: string;
        store_name: string;
    }>(`
    SELECT
      rp.id, rp.review_id, rp.reason, rp.detail, rp.state, rp.created_at,
      r.body, r.state AS review_state, o.display_reference AS order_ref,
      r.direction, u.display_name AS buyer_name, s.name AS store_name
    FROM review_reports rp
    JOIN reviews r ON r.id = rp.review_id
    JOIN orders o ON o.id = r.order_id
    JOIN users u ON u.id = o.buyer_id
    JOIN stores s ON s.id = o.store_id
    ORDER BY (rp.state = 'OPEN') DESC, rp.created_at DESC
    LIMIT 100
  `);

    const appealRes = await db.query<{
        id: string;
        review_id: string;
        reason: string;
        state: "OPEN" | "GRANTED" | "UPHELD";
        decision_note: string | null;
        created_at: string;
        body: string;
        review_state: ReviewRow["state"];
        order_ref: string;
        direction: ReviewRow["direction"];
        buyer_name: string;
        store_name: string;
    }>(`
    SELECT
      a.id, a.review_id, a.reason, a.state, a.decision_note, a.created_at,
      r.body, r.state AS review_state, o.display_reference AS order_ref,
      r.direction, u.display_name AS buyer_name, s.name AS store_name
    FROM review_appeals a
    JOIN reviews r ON r.id = a.review_id
    JOIN orders o ON o.id = r.order_id
    JOIN users u ON u.id = o.buyer_id
    JOIN stores s ON s.id = o.store_id
    ORDER BY (a.state = 'OPEN') DESC, a.created_at DESC
    LIMIT 100
  `);

    return {
        reports: reportRes.rows.map((row) => ({
            id: row.id,
            reviewId: row.review_id,
            orderId: row.order_ref,
            reviewerName:
                row.direction === "BUYER_TO_SELLER"
                    ? publicDisplayName(row.buyer_name)
                    : row.store_name,
            reason: row.reason,
            detail: row.detail,
            state: row.state,
            createdAt: row.created_at,
            reviewBody: row.body,
            reviewState: row.review_state,
            authorName:
                row.direction === "BUYER_TO_SELLER"
                    ? publicDisplayName(row.buyer_name)
                    : row.store_name
        })),
        appeals: appealRes.rows.map((row) => ({
            id: row.id,
            reviewId: row.review_id,
            orderId: row.order_ref,
            reviewBody: row.body,
            reviewState: row.review_state,
            authorName:
                row.direction === "BUYER_TO_SELLER"
                    ? publicDisplayName(row.buyer_name)
                    : row.store_name,
            reason: row.reason,
            state: row.state,
            decisionNote: row.decision_note,
            createdAt: row.created_at
        }))
    };
}

/**
 * GET /api/reviews
 * Returns the reviews authored by the viewer, published reviews about them,
 * the public store reputation and — for merchants/admins only — store-scoped
 * buyer reliability. Pending counterpart text is never returned.
 */
export async function GET(request: NextRequest) {
    const auth = await requireSession(["buyer", "merchant", "admin"]);
    if (!auth.ok) return auth.response;

    const viewerRef = auth.user.userId;
    const includeTest = isTestRequest(request);
    const testClause = includeTest ? "" : "AND NOT r.is_test";

    try {
        await releaseDueReviews(db);

        let eligible: ReviewQueueItem[] = [];
        if (auth.user.role === "buyer") {
            const res = await db.query<{
                order_ref: string;
                item: string | null;
                delivered_at: string;
                buyer_name: string;
            }>(
                `
        SELECT
          o.display_reference AS order_ref,
          (SELECT item_name FROM order_lines ol WHERE ol.order_id = o.id ORDER BY ol.item_name LIMIT 1) AS item,
          o.updated_at AS delivered_at,
          u.display_name AS buyer_name
        FROM orders o
        JOIN users u ON u.id = o.buyer_id
        WHERE u.external_ref = $1
          AND o.state = 'DELIVERED'
          AND NOT EXISTS (
            SELECT 1 FROM reviews r
            WHERE r.order_id = o.id AND r.direction = 'BUYER_TO_SELLER'
          )
        ORDER BY o.updated_at DESC
        `,
                [viewerRef]
            );
            eligible = res.rows.map((row) => ({
                orderId: row.order_ref,
                item: row.item ?? "Custom order",
                deliveredAt: row.delivered_at,
                buyer: row.buyer_name,
                existingState: null
            }));
        } else if (auth.user.role === "merchant") {
            const res = await db.query<{
                order_ref: string;
                item: string | null;
                delivered_at: string;
                buyer_name: string;
            }>(
                `
        SELECT
          o.display_reference AS order_ref,
          (SELECT item_name FROM order_lines ol WHERE ol.order_id = o.id ORDER BY ol.item_name LIMIT 1) AS item,
          o.updated_at AS delivered_at,
          u.display_name AS buyer_name
        FROM orders o
        JOIN users u ON u.id = o.buyer_id
        JOIN stores s ON s.id = o.store_id
        WHERE s.slug = $1
          AND o.state = 'DELIVERED'
          AND NOT EXISTS (
            SELECT 1 FROM reviews r
            WHERE r.order_id = o.id AND r.direction = 'SELLER_TO_BUYER'
          )
        ORDER BY o.updated_at DESC
        `,
                [DEMO_STORE_SLUG]
            );
            eligible = res.rows.map((row) => ({
                orderId: row.order_ref,
                item: row.item ?? "Custom order",
                deliveredAt: row.delivered_at,
                buyer: row.buyer_name,
                existingState: null
            }));
        }

        const mineRes = await db.query<ReviewRow>(
            `${REVIEW_SELECT} WHERE r.reviewer_ref = $1 ${testClause} ORDER BY r.created_at DESC`,
            [viewerRef]
        );
        const mine = mineRes.rows.map((row) => mapReview(row, viewerRef));

        let receivedRes;
        if (auth.user.role === "buyer") {
            receivedRes = await db.query<ReviewRow>(
                `
        ${REVIEW_SELECT}
        WHERE u.external_ref = $1
          AND r.direction = 'SELLER_TO_BUYER'
          AND r.state = 'PUBLISHED'
          ${testClause}
        ORDER BY r.published_at DESC
        `,
                [viewerRef]
            );
        } else if (auth.user.role === "merchant") {
            receivedRes = await db.query<ReviewRow>(
                `
        ${REVIEW_SELECT}
        WHERE s.slug = $1 AND r.direction = 'BUYER_TO_SELLER' AND r.state = 'PUBLISHED'
          ${testClause}
        ORDER BY r.published_at DESC
        `,
                [DEMO_STORE_SLUG]
            );
        } else {
            receivedRes = await db.query<ReviewRow>(
                `${REVIEW_SELECT} WHERE r.state = 'PUBLISHED' ${testClause} ORDER BY r.published_at DESC LIMIT 100`,
                []
            );
        }
        const received = receivedRes.rows.map((row) => mapReview(row, viewerRef));

        const publicRes = await db.query<ReviewRow>(
            `
      ${REVIEW_SELECT}
      WHERE s.slug = $1 AND r.direction = 'BUYER_TO_SELLER' AND r.state = 'PUBLISHED'
        ${testClause}
      ORDER BY r.published_at DESC
      LIMIT 50
      `,
            [DEMO_STORE_SLUG]
        );
        const publicReviews = publicRes.rows.map((row) => mapReview(row, viewerRef));
        const trustRows = publicRes.rows.map(trustReviewFromRow);

        const data: ReviewData = {
            eligible,
            mine,
            received,
            publicStore: {
                summary: summarizeRatings(trustRows.map((row) => row.rating)),
                categories: categoryAverages(trustRows),
                reviews: publicReviews
            },
            moderation: auth.user.role === "admin" ? await loadModeration() : null,
            buyerReliability:
                auth.user.role === "merchant" || auth.user.role === "admin"
                    ? await loadBuyerReliability(db)
                    : null
        };

        return NextResponse.json(
            { ok: true, data },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to load reviews:", error);
        return NextResponse.json(
            { ok: false, error: "Database error while loading reviews." },
            { status: 500, headers: { "Cache-Control": "no-store" } }
        );
    }
}

/**
 * POST /api/reviews
 * Only a delivered ("verified") order can be reviewed, once per side. Buyer
 * text is checked against the order's private values before it is stored, so
 * phone numbers and addresses cannot leak through a review.
 */
export async function POST(request: NextRequest) {
    const auth = await requireSession(["buyer", "merchant"]);
    if (!auth.ok) return auth.response;

    const direction = directionForParty(auth.user.role);
    if (!direction) {
        return NextResponse.json({ ok: false, error: "This account cannot review a transaction." }, { status: 403 });
    }

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const orderRef =
        typeof (raw as { orderId?: unknown })?.orderId === "string"
            ? ((raw as { orderId: string }).orderId.trim())
            : "";
    if (!orderRef) {
        return NextResponse.json({ ok: false, error: "Choose the order you are reviewing." }, { status: 400 });
    }

    const isTest = isTestRequest(request);
    const client = await db.connect();
    let inTransaction = false;
    try {
        await client.query("BEGIN");
        inTransaction = true;

        const orderRes = await client.query<{
            id: string;
            state: string;
            store_slug: string;
            buyer_ref: string | null;
        }>(
            `
      SELECT o.id, o.state, s.slug AS store_slug, u.external_ref AS buyer_ref
      FROM orders o
      JOIN users u ON u.id = o.buyer_id
      JOIN stores s ON s.id = o.store_id
      WHERE o.display_reference = $1
      LIMIT 1
      `,
            [orderRef]
        );
        if (orderRes.rows.length === 0) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json({ ok: false, error: `Order '${orderRef}' was not found.` }, { status: 404 });
        }
        const order = orderRes.rows[0];

        if (auth.user.role === "buyer" && order.buyer_ref !== auth.user.userId) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "Reviews are only possible on your own verified orders." },
                { status: 403 }
            );
        }
        if (auth.user.role === "merchant" && order.store_slug !== DEMO_STORE_SLUG) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json({ ok: false, error: "This order is outside your store." }, { status: 403 });
        }
        if (order.state !== "DELIVERED") {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "Only delivered transactions can be reviewed." },
                { status: 409 }
            );
        }

        const existing = await client.query(
            "SELECT 1 FROM reviews WHERE order_id = $1 AND direction = $2 LIMIT 1",
            [order.id, direction]
        );
        if (existing.rows.length > 0) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "This transaction has already been reviewed from your side." },
                { status: 409 }
            );
        }

        const privateValues = await loadPrivateOrderValues(client, order.id);
        const validation = validateReviewDraft(raw, direction, privateValues);
        if (!validation.ok) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
        }

        const reviewerRole = direction === "BUYER_TO_SELLER" ? "buyer" : "seller";
        const insertRes = await client.query<{ id: string }>(
            `
      INSERT INTO reviews (
        order_id, direction, reviewer_role, reviewer_ref, rating, categories, body,
        state, release_at, is_test
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'PENDING', $8, $9)
      RETURNING id
      `,
            [
                order.id,
                direction,
                reviewerRole,
                auth.user.userId,
                validation.data.rating,
                JSON.stringify(validation.data.categories),
                validation.data.body,
                nextReleaseAt(),
                isTest
            ]
        );

        await client.query(
            "INSERT INTO review_events (review_id, event_type, actor_ref, note) VALUES ($1, 'review.submitted', $2, $3)",
            [
                insertRes.rows[0].id,
                auth.user.userId,
                "Verified transaction review submitted into the double-blind window."
            ]
        );

        const recipientRef =
            direction === "BUYER_TO_SELLER" ? STORE_MERCHANT_REF : order.buyer_ref;
        if (recipientRef) {
            await pushNotifications(client, [
                {
                    recipientRef,
                    recipientRole: direction === "BUYER_TO_SELLER" ? "seller" : "buyer",
                    title: "New verified review",
                    body: `A review for ${orderRef} entered the double-blind window. It publishes once both sides submit or after 14 days.`,
                    targetView: "reviews",
                    targetId: orderRef,
                    isTest
                }
            ]);
        }

        await releaseDueReviews(client);

        const createdRes = await client.query<ReviewRow>(
            `${REVIEW_SELECT} WHERE r.id = $1 LIMIT 1`,
            [insertRes.rows[0].id]
        );

        await client.query("COMMIT");
        inTransaction = false;

        return NextResponse.json(
            { ok: true, review: mapReview(createdRes.rows[0], auth.user.userId) },
            { status: 201, headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        if ((error as { code?: string })?.code === "23505") {
            return NextResponse.json(
                { ok: false, error: "This transaction has already been reviewed from your side." },
                { status: 409 }
            );
        }
        console.error("Failed to submit review:", error);
        return NextResponse.json({ ok: false, error: "The review could not be saved." }, { status: 500 });
    } finally {
        client.release();
    }
}