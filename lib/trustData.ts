/**
 * Store-scoped reliability reads.
 *
 * Nothing here is public: the review route only calls the buyer variant for
 * merchant/admin sessions, and the trust endpoint is restricted to the same
 * roles. A buyer never receives their own reliability figure, because a score
 * that leaks outside the store can be used to punish a customer for raising a
 * complaint.
 */
import type { Queryable } from "./complaintData";
import { DEMO_STORE_SLUG } from "./notify";
import { publicDisplayName } from "./reviews";
import {
    computeReliability,
    type ReliabilityProfile,
    type TrustDispute,
    type TrustReview
} from "./trust";
import type { BuyerReliability } from "./domain";

export async function loadBuyerReliability(client: Queryable): Promise<BuyerReliability[]> {
    const buyers = await client.query<{
        buyer_ref: string;
        display_name: string;
        delivered: number;
    }>(
        `
        SELECT u.external_ref AS buyer_ref, u.display_name, count(*)::int AS delivered
        FROM orders o
        JOIN users u ON u.id = o.buyer_id
        JOIN stores s ON s.id = o.store_id
        WHERE s.slug = $1 AND u.external_ref IS NOT NULL
        GROUP BY u.external_ref, u.display_name
        ORDER BY u.display_name
        `,
        [DEMO_STORE_SLUG]
    );

    const result: BuyerReliability[] = [];
    for (const buyer of buyers.rows) {
        const reviewRes = await client.query<TrustReview>(
            `
            SELECT r.direction, r.rating, r.categories, r.state
            FROM reviews r
            JOIN orders o ON o.id = r.order_id
            JOIN users u ON u.id = o.buyer_id
            WHERE u.external_ref = $1 AND r.direction = 'SELLER_TO_BUYER'
            `,
            [buyer.buyer_ref]
        );
        const disputeRes = await client.query<{
            state: string;
            responsibility: TrustDispute["responsibility"];
        }>(
            `
            SELECT c.state, c.responsibility
            FROM cases c
            JOIN orders o ON o.id = c.order_id
            JOIN users u ON u.id = o.buyer_id
            WHERE u.external_ref = $1
            `,
            [buyer.buyer_ref]
        );

        result.push({
            buyerRef: buyer.buyer_ref,
            buyerName: buyer.display_name,
            publicName: publicDisplayName(buyer.display_name),
            profile: computeReliability({
                direction: "SELLER_TO_BUYER",
                reviews: reviewRes.rows,
                disputes: disputeRes.rows,
                deliveredOrders: Number(buyer.delivered),
                subject: "buyer"
            })
        });
    }
    return result;
}

export async function loadSellerReliability(client: Queryable): Promise<ReliabilityProfile> {
    const delivered = await client.query<{ count: number }>(
        `
        SELECT count(*)::int AS count
        FROM orders o
        JOIN stores s ON s.id = o.store_id
        WHERE s.slug = $1 AND o.state = 'DELIVERED'
        `,
        [DEMO_STORE_SLUG]
    );

    const reviewRes = await client.query<TrustReview>(
        `
        SELECT r.direction, r.rating, r.categories, r.state
        FROM reviews r
        JOIN orders o ON o.id = r.order_id
        JOIN stores s ON s.id = o.store_id
        WHERE s.slug = $1 AND r.direction = 'BUYER_TO_SELLER'
        `,
        [DEMO_STORE_SLUG]
    );

    const disputeRes = await client.query<{
        state: string;
        responsibility: TrustDispute["responsibility"];
    }>(
        `
        SELECT c.state, c.responsibility
        FROM cases c
        JOIN orders o ON o.id = c.order_id
        JOIN stores s ON s.id = o.store_id
        WHERE s.slug = $1
        `,
        [DEMO_STORE_SLUG]
    );

    return computeReliability({
        direction: "BUYER_TO_SELLER",
        reviews: reviewRes.rows,
        disputes: disputeRes.rows,
        deliveredOrders: Number(delivered.rows[0]?.count ?? 0),
        subject: "seller"
    });
}