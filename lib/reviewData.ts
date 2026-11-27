/**
 * Review reads shared by the review routes.
 *
 * Publication is evaluated on read, so a review that reaches its release date
 * becomes visible without needing a background worker. Private order values
 * are only used to *reject* review text and are never selected into a review
 * payload.
 */
import type { Queryable } from "./complaintData";
import type { Review } from "./domain";
import {
    counterpartDirection,
    publicDisplayName,
    releaseDateFrom,
    type ReviewDirection,
    type ReviewState
} from "./reviews";
import type { Responsibility } from "./complaints";
import { computeReliability, type TrustDispute, type TrustReview } from "./trust";

export type ReviewRow = {
    id: string;
    order_id: string;
    direction: ReviewDirection;
    rating: number;
    categories: Record<string, number> | null;
    body: string;
    state: ReviewState;
    release_at: string;
    published_at: string | null;
    created_at: string;
    reviewer_ref: string;
    reviewer_role: "buyer" | "seller";
    order_ref: string;
    buyer_name: string;
    buyer_ref: string | null;
    store_name: string;
    store_slug: string;
    report_count: number;
    open_report_count: number;
    appeal_state: "OPEN" | "GRANTED" | "UPHELD" | null;
    appeal_reason: string | null;
    appeal_decision_note: string | null;
};

export const REVIEW_SELECT = `
    SELECT
      r.id, r.order_id, r.direction, r.rating, r.categories, r.body, r.state,
      r.release_at, r.published_at, r.created_at, r.reviewer_ref, r.reviewer_role,
      o.display_reference AS order_ref,
      u.display_name AS buyer_name,
      u.external_ref AS buyer_ref,
      s.name AS store_name,
      s.slug AS store_slug,
      (SELECT count(*)::int FROM review_reports rp WHERE rp.review_id = r.id) AS report_count,
      (SELECT count(*)::int FROM review_reports rp WHERE rp.review_id = r.id AND rp.state = 'OPEN') AS open_report_count,
      ap.state AS appeal_state,
      ap.reason AS appeal_reason,
      ap.decision_note AS appeal_decision_note
    FROM reviews r
    JOIN orders o ON o.id = r.order_id
    JOIN users u ON u.id = o.buyer_id
    JOIN stores s ON s.id = o.store_id
    LEFT JOIN review_appeals ap ON ap.review_id = r.id
`;

export function mapReview(row: ReviewRow, viewerRef: string): Review {
    const authorName =
        row.direction === "BUYER_TO_SELLER"
            ? publicDisplayName(row.buyer_name)
            : row.store_name;
    const subjectName =
        row.direction === "BUYER_TO_SELLER"
            ? row.store_name
            : publicDisplayName(row.buyer_name);

    return {
        id: row.id,
        orderId: row.order_ref,
        direction: row.direction,
        rating: Number(row.rating),
        categories: row.categories ?? {},
        body: row.body,
        state: row.state,
        authorName,
        authorRole: row.reviewer_role,
        subjectName,
        isAuthor: row.reviewer_ref === viewerRef,
        createdAt: row.created_at,
        releaseAt: row.release_at,
        publishedAt: row.published_at,
        reportCount: Number(row.report_count),
        openReportCount: Number(row.open_report_count),
        appeal: row.appeal_state
            ? {
                state: row.appeal_state,
                reason: row.appeal_reason ?? "",
                decisionNote: row.appeal_decision_note
            }
            : null
    };
}

/**
 * Publishes reviews whose counterpart has submitted or whose window elapsed.
 * Running this before every read keeps the double-blind rule honest: neither
 * party's text is visible early, and neither can be held back indefinitely.
 */
export async function releaseDueReviews(client: Queryable): Promise<number> {
    const res = await client.query(`
      UPDATE reviews r
      SET state = 'PUBLISHED', published_at = COALESCE(r.published_at, NOW()), updated_at = NOW()
      WHERE r.state = 'PENDING'
        AND (
          r.release_at <= NOW()
          OR EXISTS (
            SELECT 1 FROM reviews c
            WHERE c.order_id = r.order_id AND c.direction <> r.direction
          )
        )
      RETURNING r.id
    `);
    return res.rowCount ?? 0;
}

/** Values that must never appear in public review text. */
export async function loadPrivateOrderValues(
    client: Queryable,
    orderId: string
): Promise<string[]> {
    const res = await client.query<{
        buyer_name: string;
        buyer_phone: string | null;
        recipient_name: string | null;
        line1: string | null;
        line2: string | null;
        landmark: string | null;
        city: string | null;
        postal_code: string | null;
        delivery_phone: string | null;
    }>(
        `
        SELECT
          u.display_name AS buyer_name,
          u.phone AS buyer_phone,
          snap.recipient_name,
          snap.line1,
          snap.line2,
          snap.landmark,
          snap.city,
          snap.postal_code,
          snap.phone AS delivery_phone
        FROM orders o
        JOIN users u ON u.id = o.buyer_id
        LEFT JOIN order_address_snapshots snap ON snap.order_id = o.id
        WHERE o.id = $1
        LIMIT 1
        `,
        [orderId]
    );
    const row = res.rows[0];
    if (!row) return [];
    return [
        row.buyer_name,
        row.buyer_phone ?? "",
        row.recipient_name ?? "",
        row.line1 ?? "",
        row.line2 ?? "",
        row.landmark ?? "",
        row.city ?? "",
        row.postal_code ?? "",
        row.delivery_phone ?? ""
    ].filter((value) => value.trim().length > 0);
}

/** Published rating summary used on the public storefront-facing panel. */
export function trustReviewFromRow(row: ReviewRow): TrustReview {
    return {
        direction: row.direction,
        rating: Number(row.rating),
        categories: row.categories,
        state: row.state
    };
}

export function trustDisputeFromRow(row: {
    state: string;
    responsibility: Responsibility | null;
}): TrustDispute {
    return { state: row.state, responsibility: row.responsibility };
}

export function counterpartOf(direction: ReviewDirection): ReviewDirection {
    return counterpartDirection(direction);
}

export function nextReleaseAt(now = new Date()): Date {
    return releaseDateFrom(now);
}

export { computeReliability };