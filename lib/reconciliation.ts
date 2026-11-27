import type { OrderState, PayoutStatus } from "./domain";

/**
 * Payout reconciliation is intentionally a pure function over imported rows.
 * The stored `expected_minor` and `status` columns are treated as import
 * claims only; both are re-derived here from the linked order so a stale or
 * optimistic import can never appear as a clean match.
 *
 * All amounts are integer minor units (cents) so arithmetic stays exact.
 */
export type PayoutInput = {
    id: string;
    waybill: string;
    payoutRef: string;
    orderRef: string | null;
    /** Order total in minor units, when a matching order exists. */
    orderTotalMinor: number | null;
    /** Lifecycle state of the linked order; null when nothing matched. */
    orderState: OrderState | null;
    grossMinor: number;
    deductionMinor: number;
    netMinor: number;
    /** ISO timestamp used to decide which row is the original settlement. */
    createdAt: string;
};

export type ReconciledPayout = PayoutInput & {
    /** Money the courier should have remitted; null when no order matches. */
    expectedMinor: number | null;
    /** net - expected; null when there is no expectation to compare against. */
    varianceMinor: number | null;
    status: PayoutStatus;
    /** Human-readable reason for any non-matched disposition. */
    issue: string | null;
    /** Reference of the earlier row this one duplicates, when applicable. */
    duplicateOf: string | null;
};

const round = (value: number) => Math.round(value);

function chronological(a: PayoutInput, b: PayoutInput): number {
    const byTime = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (byTime !== 0) return byTime;
    return a.id.localeCompare(b.id);
}

export function reconcilePayouts(rows: PayoutInput[]): ReconciledPayout[] {
    const ordered = [...rows].sort(chronological);
    const firstByWaybill = new Map<string, string>();
    const reconciled = new Map<string, ReconciledPayout>();

    for (const row of ordered) {
        const gross = round(row.grossMinor);
        const deduction = round(row.deductionMinor);
        const net = round(row.netMinor);

        const priorRef = firstByWaybill.get(row.waybill);
        if (priorRef) {
            reconciled.set(row.id, {
                ...row,
                grossMinor: gross,
                deductionMinor: deduction,
                netMinor: net,
                expectedMinor: null,
                varianceMinor: null,
                status: "DUPLICATE",
                issue: `Second settlement for waybill ${row.waybill} (first recorded as ${priorRef}).`,
                duplicateOf: priorRef
            });
            continue;
        }
        firstByWaybill.set(row.waybill, row.id);

        if (row.orderTotalMinor === null || row.orderState === null) {
            reconciled.set(row.id, {
                ...row,
                grossMinor: gross,
                deductionMinor: deduction,
                netMinor: net,
                expectedMinor: null,
                varianceMinor: null,
                status: "UNMATCHED",
                issue: "No order matches this waybill. Cash is unapplied until identified.",
                duplicateOf: null
            });
            continue;
        }

        // Cash can only be earned by a parcel that reached the buyer. A remittance
        // against an order in any other state has no receivable behind it.
        if (row.orderState !== "DELIVERED") {
            reconciled.set(row.id, {
                ...row,
                grossMinor: gross,
                deductionMinor: deduction,
                netMinor: net,
                expectedMinor: null,
                varianceMinor: null,
                status: "UNMATCHED",
                issue: `Linked order never reached the buyer (${row.orderState.toLowerCase()}). Cash is unapplied until verified.`,
                duplicateOf: null
            });
            continue;
        }

        const expected = round(row.orderTotalMinor) - deduction;
        const integrityIssue =
            net !== gross - deduction ? "Net paid does not equal gross minus deduction." : null;

        if (expected < 0) {
            reconciled.set(row.id, {
                ...row,
                grossMinor: gross,
                deductionMinor: deduction,
                netMinor: net,
                expectedMinor: 0,
                varianceMinor: null,
                status: "SHORT",
                issue: integrityIssue ?? "Deduction exceeds the order value. Review the courier invoice.",
                duplicateOf: null
            });
            continue;
        }

        const variance = net - expected;
        const status: PayoutStatus = variance === 0 ? "MATCHED" : variance < 0 ? "SHORT" : "OVERPAID";
        // With a consistent row the variance is exactly the gap between what the
        // courier reported collecting and the order's collectable total.
        const collectionIssue =
            gross < round(row.orderTotalMinor)
                ? "Courier collected less than the order total."
                : gross > round(row.orderTotalMinor)
                    ? "Courier collected more than the order total."
                    : null;

        reconciled.set(row.id, {
            ...row,
            grossMinor: gross,
            deductionMinor: deduction,
            netMinor: net,
            expectedMinor: expected,
            varianceMinor: variance,
            status,
            issue:
                integrityIssue ??
                collectionIssue ??
                (status === "SHORT"
                    ? "Courier remitted less than expected for this order."
                    : status === "OVERPAID"
                        ? "Courier remitted more than expected. Confirm before posting."
                        : null),
            duplicateOf: null
        });
    }

    return rows.map((row) => reconciled.get(row.id)!).filter(Boolean);
}

export type StatementSummary = {
    rowCount: number;
    matchedCount: number;
    shortCount: number;
    overpaidCount: number;
    unmatchedCount: number;
    duplicateCount: number;
    exceptionCount: number;
    grossPaidMinor: number;
    deductionsMinor: number;
    netPaidMinor: number;
    /** Expectation across identified settlements only. */
    expectedMinor: number;
    /** net - expected across identified settlements (negative = shortfall). */
    varianceMinor: number;
    matchedNetMinor: number;
    shortfallMinor: number;
    overpaymentMinor: number;
    unmatchedNetMinor: number;
    duplicateNetMinor: number;
};

export function summarizeStatement(rows: ReconciledPayout[]): StatementSummary {
    const summary: StatementSummary = {
        rowCount: rows.length,
        matchedCount: 0,
        shortCount: 0,
        overpaidCount: 0,
        unmatchedCount: 0,
        duplicateCount: 0,
        exceptionCount: 0,
        grossPaidMinor: 0,
        deductionsMinor: 0,
        netPaidMinor: 0,
        expectedMinor: 0,
        varianceMinor: 0,
        matchedNetMinor: 0,
        shortfallMinor: 0,
        overpaymentMinor: 0,
        unmatchedNetMinor: 0,
        duplicateNetMinor: 0
    };

    for (const row of rows) {
        summary.grossPaidMinor += row.grossMinor;
        summary.deductionsMinor += row.deductionMinor;
        summary.netPaidMinor += row.netMinor;

        if (row.status !== "MATCHED") summary.exceptionCount += 1;

        switch (row.status) {
            case "MATCHED":
                summary.matchedCount += 1;
                summary.matchedNetMinor += row.netMinor;
                break;
            case "SHORT":
                summary.shortCount += 1;
                break;
            case "OVERPAID":
                summary.overpaidCount += 1;
                break;
            case "UNMATCHED":
                summary.unmatchedCount += 1;
                summary.unmatchedNetMinor += row.netMinor;
                break;
            case "DUPLICATE":
                summary.duplicateCount += 1;
                summary.duplicateNetMinor += row.netMinor;
                break;
        }

        if (row.expectedMinor !== null) {
            summary.expectedMinor += row.expectedMinor;
        }

        if (row.varianceMinor !== null) {
            summary.varianceMinor += row.varianceMinor;
            if (row.varianceMinor < 0) summary.shortfallMinor += Math.abs(row.varianceMinor);
            if (row.varianceMinor > 0) summary.overpaymentMinor += row.varianceMinor;
        }
    }

    return summary;
}