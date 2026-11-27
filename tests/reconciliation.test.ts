import test from "node:test";
import assert from "node:assert/strict";
import {
    reconcilePayouts,
    summarizeStatement,
    type PayoutInput
} from "../lib/reconciliation.ts";

const payout = (overrides: Partial<PayoutInput> & { id: string }): PayoutInput => ({
    id: overrides.id,
    waybill: overrides.waybill ?? "WB-1",
    payoutRef: overrides.payoutRef ?? "PAYOUT-1",
    orderRef: overrides.orderRef ?? "COD-1",
    orderTotalMinor: overrides.orderTotalMinor === undefined ? 685000 : overrides.orderTotalMinor,
    orderState: overrides.orderState === undefined ? "DELIVERED" : overrides.orderState,
    grossMinor: overrides.grossMinor ?? 685000,
    deductionMinor: overrides.deductionMinor ?? 85000,
    netMinor: overrides.netMinor ?? 600000,
    createdAt: overrides.createdAt ?? "2026-11-14T09:00:00Z"
});

test("expected remittance is derived from order total minus deduction", () => {
    const [row] = reconcilePayouts([payout({ id: "ROW-1" })]);
    assert.equal(row.expectedMinor, 600000);
    assert.equal(row.varianceMinor, 0);
    assert.equal(row.status, "MATCHED");
    assert.equal(row.issue, null);
});

test("short and overpaid settlements carry a signed variance", () => {
    const [short] = reconcilePayouts([
        payout({ id: "ROW-2", netMinor: 590000, createdAt: "2026-11-14T09:00:00Z" })
    ]);
    assert.equal(short.status, "SHORT");
    assert.equal(short.varianceMinor, -10000);

    const [overpaid] = reconcilePayouts([
        payout({ id: "ROW-3", netMinor: 610000, createdAt: "2026-11-14T09:00:00Z" })
    ]);
    assert.equal(overpaid.status, "OVERPAID");
    assert.equal(overpaid.varianceMinor, 10000);
});

test("a payout without a matching order is unmatched with no expectation", () => {
    const [row] = reconcilePayouts([
        payout({ id: "ROW-4", waybill: "WB-UNKNOWN", orderTotalMinor: null, orderRef: null })
    ]);
    assert.equal(row.status, "UNMATCHED");
    assert.equal(row.expectedMinor, null);
    assert.equal(row.varianceMinor, null);
    assert.match(row.issue ?? "", /No order matches/i);
});

test("a repeated waybill is flagged as a duplicate of the first settlement", () => {
    const rows = reconcilePayouts([
        payout({ id: "ROW-5", createdAt: "2026-11-15T09:00:00Z" }),
        payout({ id: "ROW-6", createdAt: "2026-11-13T09:00:00Z" })
    ]);
    const first = rows.find((row) => row.id === "ROW-6");
    const second = rows.find((row) => row.id === "ROW-5");
    assert.equal(first?.status, "MATCHED");
    assert.equal(second?.status, "DUPLICATE");
    assert.equal(second?.duplicateOf, "ROW-6");
    assert.equal(second?.expectedMinor, null);
    assert.equal(second?.varianceMinor, null);
});

test("a waybill repeat outranks amount matching, even for identical amounts", () => {
    const rows = reconcilePayouts([
        payout({ id: "ROW-7", waybill: "WB-7" }),
        payout({ id: "ROW-8", waybill: "WB-7", createdAt: "2026-11-14T09:00:01Z" })
    ]);
    const duplicates = rows.filter((row) => row.status === "DUPLICATE");
    assert.equal(duplicates.length, 1);
    assert.equal(duplicates[0].id, "ROW-8");
});

test("an internally inconsistent row is reported even when the variance is zero", () => {
    const [row] = reconcilePayouts([
        payout({
            id: "ROW-9",
            grossMinor: 685000,
            deductionMinor: 85000,
            netMinor: 600000,
            orderTotalMinor: 685000
        })
    ]);
    // gross - deduction equals net here, so no integrity issue.
    assert.equal(row.issue, null);

    const [broken] = reconcilePayouts([
        payout({
            id: "ROW-10",
            waybill: "WB-10",
            grossMinor: 685000,
            deductionMinor: 85000,
            netMinor: 650000,
            orderTotalMinor: 685000
        })
    ]);
    assert.match(broken.issue ?? "", /Net paid does not equal gross minus deduction/i);
});

test("under-collection is a shortfall explained by the collection gap", () => {
    const [row] = reconcilePayouts([
        payout({
            id: "ROW-12",
            waybill: "WB-12",
            orderTotalMinor: 840000,
            grossMinor: 815000,
            deductionMinor: 25000,
            netMinor: 790000
        })
    ]);
    assert.equal(row.expectedMinor, 815000);
    assert.equal(row.varianceMinor, -25000);
    assert.equal(row.status, "SHORT");
    assert.match(row.issue ?? "", /collected less/i);
});

test("cash settled against an order that never reached the buyer is unapplied", () => {
    for (const orderState of ["ATTEMPT_FAILED", "RETURNED", "DISPATCHED"] as const) {
        const [row] = reconcilePayouts([
            payout({ id: `ROW-${orderState}`, waybill: `WB-${orderState}`, orderState })
        ]);
        assert.equal(row.status, "UNMATCHED");
        assert.equal(row.expectedMinor, null);
        assert.equal(row.varianceMinor, null);
        assert.match(row.issue ?? "", /never reached the buyer/i);
    }
});

test("a deduction larger than the order value is short with a zero expectation", () => {
    const [row] = reconcilePayouts([
        payout({ id: "ROW-11", orderTotalMinor: 50000, deductionMinor: 85000, netMinor: 0 })
    ]);
    assert.equal(row.status, "SHORT");
    assert.equal(row.expectedMinor, 0);
    assert.ok(row.issue !== null);
});

test("statement summary separates matched cash from every exception bucket", () => {
    const rows = reconcilePayouts([
        payout({ id: "ROW-A", waybill: "WB-A", createdAt: "2026-11-14T09:00:00Z" }),
        payout({
            id: "ROW-B",
            waybill: "WB-B",
            netMinor: 590000,
            createdAt: "2026-11-14T09:00:01Z"
        }),
        payout({
            id: "ROW-C",
            waybill: "WB-C",
            orderTotalMinor: null,
            orderRef: null,
            grossMinor: 420000,
            deductionMinor: 25000,
            netMinor: 395000,
            createdAt: "2026-11-14T09:00:02Z"
        }),
        payout({ id: "ROW-D", waybill: "WB-D", createdAt: "2026-11-14T09:00:03Z" }),
        payout({
            id: "ROW-E",
            waybill: "WB-D",
            createdAt: "2026-11-14T09:00:04Z"
        })
    ]);
    const summary = summarizeStatement(rows);

    assert.equal(summary.rowCount, 5);
    assert.equal(summary.matchedCount, 2);
    assert.equal(summary.shortCount, 1);
    assert.equal(summary.unmatchedCount, 1);
    assert.equal(summary.duplicateCount, 1);
    assert.equal(summary.exceptionCount, 3);
    assert.equal(summary.matchedNetMinor, 1200000);
    assert.equal(summary.shortfallMinor, 10000);
    assert.equal(summary.unmatchedNetMinor, 395000);
    assert.equal(summary.duplicateNetMinor, 600000);
    assert.equal(summary.expectedMinor, 1800000);
    assert.equal(summary.varianceMinor, -10000);
    assert.equal(summary.netPaidMinor, 1200000 + 590000 + 395000 + 600000);
});
