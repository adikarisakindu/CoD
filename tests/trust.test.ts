import test from "node:test";
import assert from "node:assert/strict";
import {
    MINIMUM_TRUST_SAMPLE,
    categoryAverages,
    computeReliability,
    countExcludedComplaints,
    responsibilityBreakdown,
    summarizeRatings
} from "../lib/trust.ts";
import type { TrustDispute, TrustReview } from "../lib/trust.ts";

const review = (rating: number, state: TrustReview["state"] = "PUBLISHED"): TrustReview => ({
    direction: "BUYER_TO_SELLER",
    rating,
    categories: { itemAccuracy: rating, communication: rating },
    state
});

test("a small sample is reported as insufficient instead of an average", () => {
    const empty = summarizeRatings([]);
    assert.equal(empty.status, "insufficient");
    assert.equal(empty.average, null);

    const two = summarizeRatings([5, 5]);
    assert.equal(two.status, "insufficient");
    assert.equal(two.average, null);
    assert.match(two.explanation, /at least 3/);

    const three = summarizeRatings([5, 4, 3]);
    assert.equal(three.status, "available");
    assert.equal(three.average, 4);
    assert.equal(three.count, 3);
});

test("only published reviews contribute to category averages", () => {
    const averages = categoryAverages([
        review(5),
        review(3),
        { ...review(1), state: "HIDDEN" },
        { ...review(1), state: "PENDING" },
        { ...review(1), state: "REMOVED" }
    ]);
    const accuracy = averages.find((item) => item.key === "itemAccuracy");
    assert.ok(accuracy);
    assert.equal(accuracy?.count, 2);
    assert.equal(accuracy?.average, 4);
});

test("unresolved complaints never appear in the responsibility breakdown", () => {
    const disputes: TrustDispute[] = [
        { state: "OPEN", responsibility: null },
        { state: "IN_REVIEW", responsibility: null },
        { state: "APPEALED", responsibility: null },
        { state: "RESOLVED", responsibility: "COURIER_RELATED" },
        { state: "RESOLVED", responsibility: "SHARED" },
        { state: "RESOLVED", responsibility: "BUYER_RELATED" },
        { state: "RESOLVED", responsibility: "UNRESOLVED" }
    ];
    const breakdown = responsibilityBreakdown(disputes);
    assert.deepEqual(breakdown, {
        buyer: 1,
        seller: 0,
        courier: 1,
        shared: 1,
        unresolved: 1
    });
    assert.equal(countExcludedComplaints(disputes), 3);
});

test("reliability needs both delivered orders and enough published reviews", () => {
    const insufficient = computeReliability({
        direction: "BUYER_TO_SELLER",
        reviews: [review(5), review(5), review(5)],
        disputes: [{ state: "OPEN", responsibility: null }],
        deliveredOrders: 2,
        subject: "seller"
    });
    assert.equal(insufficient.status, "insufficient");
    assert.equal(insufficient.rating.average, null);
    assert.equal(insufficient.excludedOpenComplaints, 1);

    const available = computeReliability({
        direction: "BUYER_TO_SELLER",
        reviews: [review(5), review(4), review(3)],
        disputes: [
            { state: "RESOLVED", responsibility: "SELLER_RELATED" },
            { state: "OPEN", responsibility: null }
        ],
        deliveredOrders: 5,
        subject: "seller"
    });
    assert.equal(available.status, "available");
    assert.equal(available.rating.average, 4);
    assert.equal(available.resolvedDisputes, 1);
    assert.equal(available.excludedOpenComplaints, 1);
    assert.equal(available.responsibility.seller, 1);
    assert.match(available.explanation, /Scoped to this store/);
});

test("an open complaint cannot move a rating", () => {
    const base = {
        direction: "SELLER_TO_BUYER" as const,
        reviews: [review(4), review(4), review(4)],
        deliveredOrders: MINIMUM_TRUST_SAMPLE,
        subject: "buyer" as const
    };
    const withoutComplaint = computeReliability({
        ...base,
        disputes: []
    });
    const withOpenComplaint = computeReliability({
        ...base,
        disputes: [{ state: "OPEN", responsibility: null }]
    });
    assert.equal(withoutComplaint.rating.average, withOpenComplaint.rating.average);
    assert.equal(withOpenComplaint.excludedOpenComplaints, 1);
    assert.equal(withOpenComplaint.resolvedDisputes, 0);
    assert.match(withOpenComplaint.explanation, /never shared outside the store/);
});