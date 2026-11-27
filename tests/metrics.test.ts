import test from "node:test";
import assert from "node:assert/strict";
import {
    buildAttentionQueue,
    computeDeliveryMetrics,
    countComplaintsByState,
    openComplaintCount,
    openPayoutCount
} from "../lib/metrics.ts";
import type { Complaint, OrderState, Payout } from "../lib/domain.ts";

const order = (state: OrderState) => ({ state });

test("completion rate counts every order while success rate counts settled orders only", () => {
    const metrics = computeDeliveryMetrics([
        order("DELIVERED"),
        order("DELIVERED"),
        order("RETURNED"),
        order("DISPATCHED"),
        order("CONFIRMED")
    ]);

    assert.equal(metrics.total, 5);
    assert.equal(metrics.delivered, 2);
    assert.equal(metrics.returned, 1);
    assert.equal(metrics.settled, 3);
    assert.equal(metrics.inFlight, 2);
    assert.equal(metrics.completionRate, 40);
    assert.ok(metrics.successRate !== null);
    assert.ok(Math.abs(metrics.successRate - 66.6666667) < 0.0001);
});

test("rates are null instead of zero when there is nothing to divide", () => {
    const empty = computeDeliveryMetrics([]);
    assert.equal(empty.completionRate, null);
    assert.equal(empty.successRate, null);

    const inFlightOnly = computeDeliveryMetrics([order("CONFIRMED"), order("DISPATCHED")]);
    assert.equal(inFlightOnly.completionRate, 0);
    assert.equal(inFlightOnly.successRate, null);
    assert.equal(inFlightOnly.inFlight, 2);
});

test("returned orders reduce success but not completion", () => {
    const metrics = computeDeliveryMetrics([
        order("DELIVERED"),
        order("RETURNED"),
        order("RETURNED")
    ]);
    assert.equal(metrics.completionRate, 33.33333333333333);
    assert.equal(metrics.successRate, 33.33333333333333);
    assert.equal(metrics.settled, 3);
});

const openComplaint = (id: string): Pick<Complaint, "id" | "subject" | "buyer" | "state"> => ({
    id,
    subject: `Subject ${id}`,
    buyer: "Buyer",
    state: "IN_REVIEW"
});

const pendingPayout = (id: string, status: Payout["status"]): Pick<Payout, "id" | "waybill" | "net" | "status"> => ({
    id,
    waybill: `WB-${id}`,
    net: 1000,
    status
});

test("attention count always equals the rendered queue length", () => {
    const complaints = [
        openComplaint("CASE-1"),
        openComplaint("CASE-2"),
        { ...openComplaint("CASE-3"), state: "RESOLVED" as const }
    ];
    const payouts = [
        pendingPayout("ROW-1", "SHORT"),
        pendingPayout("ROW-2", "UNMATCHED"),
        pendingPayout("ROW-3", "DUPLICATE"),
        pendingPayout("ROW-4", "MATCHED")
    ];

    const merchantQueue = buildAttentionQueue({ role: "merchant", complaints, payouts });
    // The original defect: five items were counted but only four were listed.
    assert.equal(merchantQueue.length, 5);
    assert.equal(openComplaintCount(complaints) + openPayoutCount(payouts), 5);

    const financeQueue = buildAttentionQueue({ role: "finance", complaints, payouts });
    assert.equal(financeQueue.length, 3);
    assert.ok(financeQueue.every((item) => item.kind === "payout"));

    const adminQueue = buildAttentionQueue({ role: "admin", complaints, payouts });
    assert.equal(adminQueue.length, 2);
    assert.ok(adminQueue.every((item) => item.kind === "complaint" && item.view === "complaints"));
});

test("resolved complaints and matched payouts never enter the queue", () => {
    const queue = buildAttentionQueue({
        role: "merchant",
        complaints: [{ ...openComplaint("CASE-9"), state: "RESOLVED" }],
        payouts: [pendingPayout("ROW-9", "MATCHED")]
    });
    assert.deepEqual(queue, []);
});

test("complaint queue counts are computed by state", () => {
    const counts = countComplaintsByState([
        { state: "IN_REVIEW" },
        { state: "IN_REVIEW" },
        { state: "APPEALED" },
        { state: "RESOLVED" },
        { state: "OPEN" }
    ]);
    assert.equal(counts.all, 5);
    assert.equal(counts.IN_REVIEW, 2);
    assert.equal(counts.APPEALED, 1);
    assert.equal(counts.RESOLVED, 1);
    assert.equal(counts.OPEN, 1);
});
