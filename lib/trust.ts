/**
 * Evidence-labelled reliability.
 *
 * Two rules drive everything here:
 *   1. Only published reviews of verified transactions and *resolved* disputes
 *      are counted. Open complaints and AI suggestions never move a figure.
 *   2. A sample that is too small is reported as insufficient data instead of
 *      being turned into a misleading average.
 *
 * Buyer reliability is store-scoped and never leaves the merchant/admin API;
 * this module only does arithmetic, the authorization lives in the route.
 */
import type { Responsibility } from "./complaints";
import type { ReviewDirection, ReviewState } from "./reviews";

export const MINIMUM_TRUST_SAMPLE = 3;

export type TrustReview = {
    direction: ReviewDirection;
    rating: number;
    categories: Record<string, number> | null;
    state: ReviewState;
};

export type TrustDispute = {
    state: string;
    responsibility: Responsibility | null;
};

export type RatingSummary = {
    status: "insufficient" | "available";
    average: number | null;
    count: number;
    minimumSample: number;
    explanation: string;
};

export type CategoryAverage = {
    key: string;
    average: number;
    count: number;
};

export type ResponsibilityBreakdown = {
    buyer: number;
    seller: number;
    courier: number;
    shared: number;
    unresolved: number;
};

export type ReliabilityProfile = {
    status: "insufficient" | "available";
    rating: RatingSummary;
    deliveredOrders: number;
    resolvedDisputes: number;
    excludedOpenComplaints: number;
    responsibility: ResponsibilityBreakdown;
    categoryAverages: CategoryAverage[];
    explanation: string;
};

export function summarizeRatings(ratings: number[]): RatingSummary {
    if (ratings.length < MINIMUM_TRUST_SAMPLE) {
        return {
            status: "insufficient",
            average: null,
            count: ratings.length,
            minimumSample: MINIMUM_TRUST_SAMPLE,
            explanation:
                ratings.length === 0
                    ? "No published reviews yet. Reliability stays hidden until there is real evidence."
                    : `Only ${ratings.length} published ${ratings.length === 1 ? "review" : "reviews"}; at least ${MINIMUM_TRUST_SAMPLE} are needed before an average is shown.`
        };
    }
    const total = ratings.reduce((sum, value) => sum + value, 0);
    return {
        status: "available",
        average: Math.round((total / ratings.length) * 10) / 10,
        count: ratings.length,
        minimumSample: MINIMUM_TRUST_SAMPLE,
        explanation: `Average of ${ratings.length} published reviews from verified transactions.`
    };
}

export function categoryAverages(reviews: TrustReview[]): CategoryAverage[] {
    const buckets = new Map<string, { total: number; count: number }>();
    for (const review of reviews) {
        if (review.state !== "PUBLISHED" || !review.categories) continue;
        for (const [key, value] of Object.entries(review.categories)) {
            if (typeof value !== "number") continue;
            const bucket = buckets.get(key) ?? { total: 0, count: 0 };
            bucket.total += value;
            bucket.count += 1;
            buckets.set(key, bucket);
        }
    }
    return [...buckets.entries()]
        .map(([key, bucket]) => ({
            key,
            average: Math.round((bucket.total / bucket.count) * 10) / 10,
            count: bucket.count
        }))
        .sort((left, right) => left.key.localeCompare(right.key));
}

export function responsibilityBreakdown(disputes: TrustDispute[]): ResponsibilityBreakdown {
    const breakdown: ResponsibilityBreakdown = {
        buyer: 0,
        seller: 0,
        courier: 0,
        shared: 0,
        unresolved: 0
    };
    for (const dispute of disputes) {
        // Only a human decision on a resolved complaint counts.
        if (dispute.state !== "RESOLVED") continue;
        switch (dispute.responsibility) {
            case "BUYER_RELATED":
                breakdown.buyer += 1;
                break;
            case "SELLER_RELATED":
                breakdown.seller += 1;
                break;
            case "COURIER_RELATED":
                breakdown.courier += 1;
                break;
            case "SHARED":
                breakdown.shared += 1;
                break;
            default:
                breakdown.unresolved += 1;
        }
    }
    return breakdown;
}

export function countExcludedComplaints(disputes: TrustDispute[]): number {
    return disputes.filter(
        (dispute) => dispute.state === "OPEN" || dispute.state === "IN_REVIEW" || dispute.state === "APPEALED"
    ).length;
}

export function computeReliability(input: {
    direction: ReviewDirection;
    reviews: TrustReview[];
    disputes: TrustDispute[];
    deliveredOrders: number;
    subject: "buyer" | "seller";
}): ReliabilityProfile {
    const published = input.reviews.filter((review) => review.state === "PUBLISHED");
    const ratings = summarizeRatings(published.map((review) => review.rating));
    const breakdown = responsibilityBreakdown(input.disputes);
    const resolved = input.disputes.filter((dispute) => dispute.state === "RESOLVED").length;
    const excluded = countExcludedComplaints(input.disputes);

    const status =
        ratings.status === "available" && input.deliveredOrders >= MINIMUM_TRUST_SAMPLE
            ? "available"
            : "insufficient";

    const explanation =
        status === "available"
            ? `${ratings.explanation} Scoped to this store and based on ${input.deliveredOrders} delivered orders.${input.subject === "buyer" ? " Buyer reliability stays private and is never shared outside the store." : ""
            }`
            : input.subject === "buyer"
                ? `Buyer reliability needs ${MINIMUM_TRUST_SAMPLE} delivered orders and ${MINIMUM_TRUST_SAMPLE} published seller reviews within this store. It is never shared outside the store.`
                : `Seller reliability needs ${MINIMUM_TRUST_SAMPLE} delivered orders and ${MINIMUM_TRUST_SAMPLE} published buyer reviews before an average is shown.`;

    return {
        status,
        // A figure that is not safe to trust is not returned at all: the UI
        // shows the insufficient-data explanation instead of a number.
        rating: status === "available" ? ratings : { ...ratings, average: null },
        deliveredOrders: input.deliveredOrders,
        resolvedDisputes: resolved,
        excludedOpenComplaints: excluded,
        responsibility: breakdown,
        categoryAverages: categoryAverages(published),
        explanation
    };
}