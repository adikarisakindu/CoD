/**
 * Complaint domain rules.
 *
 * The workflow is deliberately small and explicit so every transition can be
 * checked by the API before a row is written:
 *
 *   OPEN ──reply from the other party──▶ IN_REVIEW
 *   OPEN / IN_REVIEW ──administrator decision──▶ RESOLVED
 *   OPEN / IN_REVIEW ──reporter withdraws──▶ WITHDRAWN
 *   RESOLVED ──party appeals──▶ APPEALED
 *   APPEALED ──administrator upholds/overturns──▶ RESOLVED
 *
 * AI assistance never appears in this file: suggestions are computed for the
 * reviewer in `lib/triage.ts` and cannot mutate state.
 */

export type ComplaintState = "OPEN" | "IN_REVIEW" | "APPEALED" | "RESOLVED" | "WITHDRAWN";

export const COMPLAINT_STATES: readonly ComplaintState[] = [
    "OPEN",
    "IN_REVIEW",
    "APPEALED",
    "RESOLVED",
    "WITHDRAWN"
];

export const COMPLAINT_CATEGORIES = [
    "NOT_RECEIVED",
    "DAMAGED",
    "WRONG_ITEM",
    "MISSING_ITEM",
    "LATE_DELIVERY",
    "PAYMENT_ISSUE",
    "ADDRESS_PROBLEM",
    "OTHER"
] as const;

export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];

export const COMPLAINT_CATEGORY_LABELS: Record<ComplaintCategory, string> = {
    NOT_RECEIVED: "Parcel not received",
    DAMAGED: "Parcel damaged",
    WRONG_ITEM: "Wrong item delivered",
    MISSING_ITEM: "Item missing from parcel",
    LATE_DELIVERY: "Delivery late or stalled",
    PAYMENT_ISSUE: "Cash payment discrepancy",
    ADDRESS_PROBLEM: "Address or contact problem",
    OTHER: "Something else"
};

export const DESIRED_OUTCOMES = [
    "REFUND",
    "REPLACEMENT",
    "RETRY_DELIVERY",
    "APOLOGY",
    "OTHER"
] as const;

export type DesiredOutcome = (typeof DESIRED_OUTCOMES)[number];

export const DESIRED_OUTCOME_LABELS: Record<DesiredOutcome, string> = {
    REFUND: "Refund",
    REPLACEMENT: "Replacement",
    RETRY_DELIVERY: "Retry the delivery",
    APOLOGY: "Acknowledged explanation",
    OTHER: "Other outcome"
};

export const SEVERITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const RESPONSIBILITIES = [
    "BUYER_RELATED",
    "SELLER_RELATED",
    "COURIER_RELATED",
    "SHARED",
    "UNRESOLVED"
] as const;

export type Responsibility = (typeof RESPONSIBILITIES)[number];

export const RESPONSIBILITY_LABELS: Record<Responsibility, string> = {
    BUYER_RELATED: "Buyer-related",
    SELLER_RELATED: "Seller-related",
    COURIER_RELATED: "Courier-related",
    SHARED: "Shared",
    UNRESOLVED: "No attribution"
};

export type ComplaintPartyRole = "buyer" | "seller";

export const COMPLAINT_LIMITS = {
    subject: 120,
    description: 1500,
    message: 2000,
    resolution: 1000,
    appeal: 1000,
    evidenceBytes: 5 * 1024 * 1024,
    evidencePerParty: 6
} as const;

export const EVIDENCE_CONTENT_TYPES = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "application/pdf"
] as const;

export type EvidenceContentType = (typeof EVIDENCE_CONTENT_TYPES)[number];

export type ComplaintDraft = {
    orderId: string;
    category: ComplaintCategory;
    description: string;
    desiredOutcome: DesiredOutcome;
    severity: Severity;
    subject?: string;
};

const isOneOf = <T extends string>(value: unknown, values: readonly T[]): value is T =>
    typeof value === "string" && (values as readonly string[]).includes(value);

/**
 * Order states that can still be disputed. A parcel that is confirmed but not
 * yet dispatched can be corrected, and a settled delivery can be refunded, so
 * every order state is eligible. The check exists to keep the rule explicit and
 * to reject unknown states coming from the client.
 */
const DISPUTABLE_ORDER_STATES = [
    "CONFIRMED",
    "APPROVED",
    "DISPATCHED",
    "ATTEMPT_FAILED",
    "DELIVERED",
    "RETURNED"
] as const;

export function isDisputableOrderState(state: string): boolean {
    return (DISPUTABLE_ORDER_STATES as readonly string[]).includes(state);
}

export function validateComplaintDraft(
    raw: unknown
): { ok: true; data: ComplaintDraft } | { ok: false; error: string } {
    if (!raw || typeof raw !== "object") {
        return { ok: false, error: "Request body must be a JSON object." };
    }
    const body = raw as Record<string, unknown>;

    if (typeof body.orderId !== "string" || body.orderId.trim().length === 0) {
        return { ok: false, error: "Choose the order this complaint is about." };
    }
    if (!isOneOf(body.category, COMPLAINT_CATEGORIES)) {
        return { ok: false, error: "Choose a valid complaint category." };
    }
    if (typeof body.description !== "string") {
        return { ok: false, error: "Describe what happened." };
    }
    const description = body.description.trim().replace(/\s+/g, " ");
    if (description.length < 20) {
        return { ok: false, error: "Describe what happened in at least 20 characters." };
    }
    if (description.length > COMPLAINT_LIMITS.description) {
        return {
            ok: false,
            error: `The description must be ${COMPLAINT_LIMITS.description} characters or fewer.`
        };
    }
    if (!isOneOf(body.desiredOutcome, DESIRED_OUTCOMES)) {
        return { ok: false, error: "Choose the outcome you are asking for." };
    }
    const severity = body.severity === undefined ? "MEDIUM" : body.severity;
    if (!isOneOf(severity, SEVERITIES)) {
        return { ok: false, error: "Severity must be low, medium or high." };
    }

    let subject = `${COMPLAINT_CATEGORY_LABELS[body.category]} · ${body.orderId.trim()}`;
    if (typeof body.subject === "string" && body.subject.trim().length > 0) {
        const trimmed = body.subject.trim();
        if (trimmed.length > COMPLAINT_LIMITS.subject) {
            return {
                ok: false,
                error: `The subject must be ${COMPLAINT_LIMITS.subject} characters or fewer.`
            };
        }
        subject = trimmed;
    }

    return {
        ok: true,
        data: {
            orderId: body.orderId.trim(),
            category: body.category,
            description,
            desiredOutcome: body.desiredOutcome,
            severity,
            subject
        }
    };
}

export function validateMessageBody(raw: unknown): { ok: true; body: string } | { ok: false; error: string } {
    if (typeof raw !== "string") {
        return { ok: false, error: "Write a message before sending it." };
    }
    const body = raw.trim();
    if (body.length === 0) {
        return { ok: false, error: "Write a message before sending it." };
    }
    if (body.length > COMPLAINT_LIMITS.message) {
        return {
            ok: false,
            error: `Messages must be ${COMPLAINT_LIMITS.message} characters or fewer.`
        };
    }
    return { ok: true, body };
}

export function validateResolution(raw: unknown): {
    ok: true;
    responsibility: Responsibility;
    summary: string;
} | { ok: false; error: string } {
    if (!raw || typeof raw !== "object") {
        return { ok: false, error: "Request body must be a JSON object." };
    }
    const body = raw as Record<string, unknown>;
    if (!isOneOf(body.responsibility, RESPONSIBILITIES)) {
        return { ok: false, error: "Choose a responsibility for the resolution." };
    }
    if (typeof body.summary !== "string") {
        return { ok: false, error: "A resolution summary is required." };
    }
    const summary = body.summary.trim();
    if (summary.length < 20) {
        return { ok: false, error: "Explain the resolution in at least 20 characters." };
    }
    if (summary.length > COMPLAINT_LIMITS.resolution) {
        return { ok: false, error: "The resolution summary is too long." };
    }
    return { ok: true, responsibility: body.responsibility, summary };
}

export function validateAppealReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
    if (typeof raw !== "string") {
        return { ok: false, error: "Explain why the decision should be reviewed." };
    }
    const reason = raw.trim();
    if (reason.length < 20) {
        return { ok: false, error: "Explain the appeal in at least 20 characters." };
    }
    if (reason.length > COMPLAINT_LIMITS.appeal) {
        return { ok: false, error: "The appeal text is too long." };
    }
    return { ok: true, reason };
}

/** Who may see and act on a complaint. */
export type ComplaintAccess = {
    canView: boolean;
    canReply: boolean;
    canResolve: boolean;
    canAppeal: boolean;
    canWithdraw: boolean;
};

export function complaintAccess(input: {
    role: "merchant" | "buyer" | "finance" | "admin";
    isParty: boolean;
    state: string;
    reporterRole: string;
    hasOpenAppeal: boolean;
}): ComplaintAccess {
    const party = input.isParty && (input.role === "buyer" || input.role === "merchant");
    const admin = input.role === "admin";
    const open = input.state === "OPEN" || input.state === "IN_REVIEW";
    const isReporter =
        (input.role === "buyer" && input.reporterRole === "buyer") ||
        (input.role === "merchant" && input.reporterRole === "seller");

    return {
        canView: party || admin,
        canReply: (party || admin) && input.state !== "WITHDRAWN",
        canResolve: admin && open,
        canAppeal: party && input.state === "RESOLVED" && !input.hasOpenAppeal,
        canWithdraw: party && isReporter && open
    };
}

/**
 * A reply from the other party moves an open complaint into review. Replies in
 * a review, appeal or closed thread never move the state on their own — only a
 * human decision does.
 */
export function stateAfterReply(current: ComplaintState, authorRole: string, reporterRole: string): ComplaintState {
    if (current !== "OPEN") return current;
    if (authorRole === reporterRole) return current;
    return "IN_REVIEW";
}

/** Legacy attribution column mirrors the human decision for older views. */
export function responsibilityToAttribution(responsibility: Responsibility): string {
    return responsibility === "UNRESOLVED" ? "UNKNOWN" : responsibility;
}

export function isOpenComplaintState(state: string): boolean {
    return state === "OPEN" || state === "IN_REVIEW" || state === "APPEALED";
}