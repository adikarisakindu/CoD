import test from "node:test";
import assert from "node:assert/strict";
import {
    minorToDecimalString,
    moneyToMinor,
    parseStatementCsv,
    statementToCsv,
    validateStatementRows,
    verifiedSettledMinor
} from "../lib/finance.ts";
import type { ReconciledPayout } from "../lib/reconciliation.ts";

test("decimal LKR strings convert to exact integer minor units", () => {
    assert.equal(moneyToMinor("12900"), 1290000);
    assert.equal(moneyToMinor("12,900.50"), 1290050);
    assert.equal(moneyToMinor("Rs 12900.5"), 1290050);
    assert.equal(moneyToMinor("LKR 0.05"), 5);
    assert.equal(moneyToMinor(12900.5), 1290050);

    assert.equal(moneyToMinor("1.234"), null);
    assert.equal(moneyToMinor("-10"), null);
    assert.equal(moneyToMinor("12 900"), null);
    assert.equal(moneyToMinor(""), null);
    assert.equal(moneyToMinor(Number.NaN), null);
    assert.equal(moneyToMinor(null), null);
});

test("minor units format back to a canonical decimal string", () => {
    assert.equal(minorToDecimalString(1290050), "12900.50");
    assert.equal(minorToDecimalString(5), "0.05");
    assert.equal(minorToDecimalString(0), "0.00");
    assert.equal(minorToDecimalString(-1200), "-12.00");
});

test("CSV statements accept documented header aliases", () => {
    const csv = [
        "Tracking Number,Payout Ref,Order Ref,Courier,Collected Amount,Courier Fee,Net Paid,Date",
        'WB-1001,PO-77,COD-1001,Pronto,"12,900.50","450.00","12,450.50",2026-11-20'
    ].join("\n");

    const parsed = parseStatementCsv(csv);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.rows.length, 1);
    const row = parsed.rows[0];
    assert.equal(row.waybill, "WB-1001");
    assert.equal(row.payoutRef, "PO-77");
    assert.equal(row.orderRef, "COD-1001");
    assert.equal(row.courier, "Pronto");
    assert.equal(row.grossMinor, 1290050);
    assert.equal(row.deductionMinor, 45000);
    assert.equal(row.netMinor, 1245050);
    assert.equal(row.collectedAt, "2026-11-20");
});

test("CSV import rejects a missing header row or unusable rows", () => {
    assert.equal(parseStatementCsv("waybill\n").ok, false);
    assert.equal(parseStatementCsv("waybill,net\nWB-1,10\n").ok, false);
    assert.equal(parseStatementCsv("waybill,net\nWB-1001,not-money\n").ok, false);
});

test("statement rows reject malformed waybills and negative money", () => {
    const good = {
        payoutRef: "PO-1",
        waybill: "WB-1001",
        orderRef: "COD-1001",
        courier: "Pronto",
        grossMinor: "1000.00",
        deductionMinor: "100.00",
        netMinor: "900.00"
    };

    const valid = validateStatementRows([good]);
    assert.equal(valid.ok, true);

    assert.equal(validateStatementRows([{ ...good, waybill: "x y" }]).ok, false);
    assert.equal(validateStatementRows([{ ...good, grossMinor: "-1" }]).ok, false);
    assert.equal(validateStatementRows([{ ...good, netMinor: "oops" }]).ok, false);
    assert.equal(validateStatementRows([{ ...good, collectedAt: "not-a-date" }]).ok, false);
    assert.equal(validateStatementRows([]).ok, false);
});

function payout(overrides: Partial<ReconciledPayout> = {}): ReconciledPayout {
    return {
        id: "p1",
        waybill: "WB-1001",
        payoutRef: "PO-1",
        orderRef: "COD-1001",
        orderTotalMinor: 1290000,
        orderState: "DELIVERED",
        grossMinor: 1290000,
        deductionMinor: 45000,
        netMinor: 1245000,
        createdAt: "2026-11-20T09:00:00.000Z",
        expectedMinor: 1290000,
        varianceMinor: 0,
        status: "MATCHED",
        issue: null,
        duplicateOf: null,
        ...overrides
    };
}

test("only matched or explicitly resolved rows count as verified settled cash", () => {
    const rows = [
        payout({ id: "matched", status: "MATCHED", netMinor: 100000 }),
        payout({ id: "short", status: "SHORT", netMinor: 90000 }),
        payout({ id: "over", status: "OVERPAID", netMinor: 110000 }),
        payout({ id: "unmatched", status: "UNMATCHED", netMinor: 50000 }),
        payout({ id: "duplicate", status: "DUPLICATE", netMinor: 100000 })
    ];

    assert.equal(verifiedSettledMinor(rows, new Set()), 100000);
    assert.equal(verifiedSettledMinor(rows, new Set(["short"])), 190000);
    assert.equal(verifiedSettledMinor(rows, new Set(["short", "unmatched"])), 240000);
});

test("statement export quotes values that would break the CSV", () => {
    const csv = statementToCsv([
        {
            waybill: "WB-1001",
            payoutRef: "PO-1",
            orderRef: 'COD-",1001',
            grossMinor: 1290050,
            deductionMinor: 45000,
            netMinor: 1245050,
            status: "SHORT",
            resolutionState: "RESOLVED"
        }
    ]);
    const [header, body] = csv.split("\n");
    assert.equal(header, "waybill,payoutRef,orderRef,gross,deduction,net,status,resolution");
    assert.ok(body.includes('"COD-"",1001"'));
    assert.ok(body.includes("12900.50"));
    assert.ok(body.includes("12450.50"));
    assert.ok(body.includes("RESOLVED"));
});

test("exported statements can be parsed again by the importer", () => {
    const csv = statementToCsv([
        {
            waybill: "WB-2002",
            payoutRef: "PO-2",
            orderRef: "COD-2002",
            grossMinor: 500000,
            deductionMinor: 0,
            netMinor: 500000,
            status: "MATCHED",
            resolutionState: "NONE"
        }
    ]);
    const parsed = parseStatementCsv(csv);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.rows[0].waybill, "WB-2002");
    assert.equal(parsed.rows[0].payoutRef, "PO-2");
    assert.equal(parsed.rows[0].netMinor, 500000);
});
