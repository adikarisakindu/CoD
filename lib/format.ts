import type { CaseCategory, CaseState, OrderState, PayoutStatus } from "./domain";
import {
    COMPLAINT_CATEGORY_LABELS,
    DESIRED_OUTCOME_LABELS,
    RESPONSIBILITY_LABELS,
    type ComplaintCategory,
    type DesiredOutcome,
    type Responsibility
} from "./complaints.ts";

export type Tone = "ok" | "warn" | "danger" | "neutral" | "accent";

const amount = new Intl.NumberFormat("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
});

/**
 * Currency is always rendered from a major-unit number with exactly two decimals
 * so ledger columns stay optically aligned with tabular numerals.
 */
export function money(value: number): string {
    return `Rs. ${amount.format(Number.isFinite(value) ? value : 0)}`;
}

export function signedMoney(value: number): string {
    if (value === 0) return money(0);
    const sign = value > 0 ? "+" : "\u2212";
    return `${sign}${money(Math.abs(value))}`;
}

export function percent(value: number, fractionDigits = 1): string {
    return `${value.toFixed(fractionDigits)}%`;
}

export function plural(count: number, singular: string, pluralForm?: string): string {
    return count === 1 ? singular : pluralForm ?? `${singular}s`;
}

const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Colombo"
});

const dateFormat = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo"
});

/** Timestamps are always rendered in the store's timezone, never the browser's. */
export function formatDateTime(value: string | null | undefined): string {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : dateTimeFormat.format(date);
}

export function formatDate(value: string | null | undefined): string {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : dateFormat.format(date);
}

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function initialsOf(name: string): string {
    return name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? "")
        .join("");
}

const orderStateLabels: Record<OrderState, string> = {
    CONFIRMED: "Confirmed",
    APPROVED: "Approved",
    PACKING: "Packing",
    READY_FOR_DISPATCH: "Ready for dispatch",
    DISPATCHED: "Dispatched",
    IN_TRANSIT: "In transit",
    OUT_FOR_DELIVERY: "Out for delivery",
    DELIVERED: "Delivered",
    ATTEMPT_FAILED: "Attempt failed",
    RETURN_REQUESTED: "Return requested",
    RETURN_IN_TRANSIT: "Return in transit",
    RETURNED: "Returned",
    CANCELLED: "Cancelled",
    REJECTED: "Rejected"
};

const caseStateLabels: Record<CaseState, string> = {
    OPEN: "Open",
    IN_REVIEW: "In review",
    APPEALED: "Appealed",
    RESOLVED: "Resolved",
    WITHDRAWN: "Withdrawn"
};

const caseCategoryLabels: Record<CaseCategory, string> = {
    UNKNOWN: "Unattributed",
    BUYER_RELATED: "Buyer-related",
    SELLER_RELATED: "Seller-related",
    COURIER_RELATED: "Courier-related",
    SHARED: "Shared"
};

const payoutStatusLabels: Record<PayoutStatus, string> = {
    MATCHED: "Matched",
    SHORT: "Short",
    OVERPAID: "Overpaid",
    UNMATCHED: "Unmatched",
    DUPLICATE: "Duplicate"
};

export const orderStateLabel = (state: OrderState): string => orderStateLabels[state] ?? state;
export const caseStateLabel = (state: CaseState): string => caseStateLabels[state] ?? state;
export const caseCategoryLabel = (category: CaseCategory): string =>
    caseCategoryLabels[category] ?? category;
export const payoutStatusLabel = (status: PayoutStatus): string =>
    payoutStatusLabels[status] ?? status;

export function orderTone(state: OrderState): Tone {
    switch (state) {
        case "DELIVERED":
            return "ok";
        case "ATTEMPT_FAILED":
        case "RETURN_REQUESTED":
            return "warn";
        case "RETURNED":
        case "CANCELLED":
        case "REJECTED":
            return "danger";
        case "CONFIRMED":
        case "APPROVED":
        case "PACKING":
        case "READY_FOR_DISPATCH":
            return "accent";
        default:
            return "neutral";
    }
}

export function caseTone(state: CaseState): Tone {
    switch (state) {
        case "RESOLVED":
            return "ok";
        case "APPEALED":
            return "danger";
        case "OPEN":
        case "IN_REVIEW":
            return "warn";
        default:
            return "neutral";
    }
}

export const complaintCategoryLabel = (category: ComplaintCategory): string =>
    COMPLAINT_CATEGORY_LABELS[category] ?? category;

export const desiredOutcomeLabel = (outcome: DesiredOutcome): string =>
    DESIRED_OUTCOME_LABELS[outcome] ?? outcome;

export const responsibilityLabel = (responsibility: Responsibility): string =>
    RESPONSIBILITY_LABELS[responsibility] ?? responsibility;

export function severityTone(severity: string): Tone {
    if (severity === "HIGH") return "danger";
    if (severity === "MEDIUM") return "warn";
    return "neutral";
}

export function categoryTone(category: CaseCategory): Tone {
    return category === "UNKNOWN" ? "neutral" : "accent";
}

export function payoutTone(status: PayoutStatus): Tone {
    switch (status) {
        case "MATCHED":
            return "ok";
        case "SHORT":
            return "warn";
        case "OVERPAID":
        case "UNMATCHED":
        case "DUPLICATE":
            return "danger";
        default:
            return "neutral";
    }
}