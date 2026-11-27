import type { CaseState, Complaint, OrderState, Payout, Role } from "./domain";

/* ==========================================================================
   Delivery performance
   ========================================================================== */

export type DeliveryMetrics = {
    /** Every order in scope. */
    total: number;
    delivered: number;
    returned: number;
    /** Orders that have not reached a terminal outcome yet. */
    inFlight: number;
    /** Orders with a settled outcome: delivered or returned. */
    settled: number;
    /**
     * Share of all orders that were delivered. This is a throughput measure and
     * deliberately includes orders still in transit.
     */
    completionRate: number | null;
    /**
     * Share of settled orders that were delivered. Attempted failures are not
     * settled, so this is the success rate of finished deliveries only.
     */
    successRate: number | null;
};

export function computeDeliveryMetrics(orders: { state: OrderState }[]): DeliveryMetrics {
    const total = orders.length;
    let delivered = 0;
    let returned = 0;

    for (const order of orders) {
        if (order.state === "DELIVERED") delivered += 1;
        if (order.state === "RETURNED") returned += 1;
    }

    const settled = delivered + returned;

    return {
        total,
        delivered,
        returned,
        inFlight: total - settled,
        settled,
        completionRate: total > 0 ? (delivered / total) * 100 : null,
        successRate: settled > 0 ? (delivered / settled) * 100 : null
    };
}

/* ==========================================================================
   Attention queue
   ========================================================================== */
export type AttentionTarget = "complaints" | "finance";

export type AttentionItem =
    | {
        kind: "complaint";
        id: string;
        title: string;
        buyer: string;
        state: CaseState;
        view: AttentionTarget;
    }
    | {
        kind: "payout";
        id: string;
        waybill: string;
        net: number;
        status: Payout["status"];
        view: "finance";
    };

/**
 * The single source of truth for both the "open attention" figure and the
 * "Needs attention" list. They can never disagree because the figure is the
 * length of the list that is rendered.
 */
export function buildAttentionQueue({
    role,
    complaints,
    payouts
}: {
    role: Role;
    complaints: Pick<Complaint, "id" | "subject" | "buyer" | "state">[];
    payouts: Pick<Payout, "id" | "waybill" | "net" | "status">[];
}): AttentionItem[] {
    const items: AttentionItem[] = [];

    if (role !== "finance") {
        const openComplaints = complaints.filter((item) => item.state !== "RESOLVED");
        for (const item of openComplaints) {
            items.push({
                kind: "complaint",
                id: item.id,
                title: item.subject,
                buyer: item.buyer,
                state: item.state,
                view: "complaints"
            });
        }
    }

    if (role !== "admin") {
        const pendingPayouts = payouts.filter((item) => item.status !== "MATCHED");
        for (const row of pendingPayouts) {
            items.push({
                kind: "payout",
                id: row.id,
                waybill: row.waybill,
                net: row.net,
                status: row.status,
                view: "finance"
            });
        }
    }

    return items;
}

export function openComplaintCount(complaints: Pick<Complaint, "state">[]): number {
    return complaints.filter((item) => item.state !== "RESOLVED").length;
}

export function openPayoutCount(payouts: Pick<Payout, "status">[]): number {
    return payouts.filter((item) => item.status !== "MATCHED").length;
}

export type ComplaintQueueCounts = Record<"all" | CaseState, number>;

export function countComplaintsByState(
    complaints: Pick<Complaint, "state">[]
): ComplaintQueueCounts {
    const counts: ComplaintQueueCounts = {
        all: complaints.length,
        OPEN: 0,
        IN_REVIEW: 0,
        APPEALED: 0,
        RESOLVED: 0,
        WITHDRAWN: 0
    };
    for (const item of complaints) counts[item.state] += 1;
    return counts;
}