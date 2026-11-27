/**
 * Verified transaction review rules.
 *
 * Publication is double-blind: a review stays PENDING until the other side of
 * the same order also submits, or until a fixed window elapses. That removes
 * the incentive to retaliate, because neither party can read the other's text
 * before publishing their own.
 *
 * Privacy is enforced before a row is written: phone numbers, e-mail addresses
 * and delivery address fragments taken from the order are rejected rather than
 * stored and later redacted in the browser.
 */

export type ReviewDirection = "BUYER_TO_SELLER" | "SELLER_TO_BUYER";
export type ReviewState = "PENDING" | "PUBLISHED" | "HIDDEN" | "REMOVED";
export type ReviewParty = "buyer" | "seller";

export const REVIEW_STATES: readonly ReviewState[] = ["PENDING", "PUBLISHED", "HIDDEN", "REMOVED"];

export const DOUBLE_BLIND_WINDOW_DAYS = 14;

export const REVIEW_LIMITS = {
    body: 1200,
    minimumBody: 20,
    reportDetail: 500,
    appeal: 1000,
    moderationNote: 1000
} as const;

export type ReviewCategoryKey =
    | "itemAccuracy"
    | "communication"
    | "deliveryCare"
    | "valueForMoney"
    | "addressClarity"
    | "availability"
    | "paymentReadiness";

export const REVIEW_CATEGORIES: Record<
    ReviewDirection,
    { key: ReviewCategoryKey; label: string; hint: string }[]
> = {
    BUYER_TO_SELLER: [
        { key: "itemAccuracy", label: "Item accuracy", hint: "Did the parcel match what was described?" },
        { key: "communication", label: "Communication", hint: "Were updates clear and timely?" },
        { key: "deliveryCare", label: "Delivery care", hint: "Was the parcel packed and handed over well?" },
        { key: "valueForMoney", label: "Value", hint: "Was the price fair for what arrived?" }
    ],
    SELLER_TO_BUYER: [
        { key: "communication", label: "Communication", hint: "Was the buyer reachable and clear?" },
        { key: "addressClarity", label: "Address clarity", hint: "Was the delivery address usable?" },
        { key: "availability", label: "Availability", hint: "Was someone available to receive the parcel?" },
        { key: "paymentReadiness", label: "Payment readiness", hint: "Was the cash ready at handover?" }
    ]
};

export type ReviewDraft = {
    orderId: string;
    direction: ReviewDirection;
    rating: number;
    categories: Record<string, number>;
    body: string;
};

export function directionForParty(role: string): ReviewDirection | null {
    if (role === "buyer") return "BUYER_TO_SELLER";
    if (role === "merchant") return "SELLER_TO_BUYER";
    return null;
}

function normalize(value: string): string {
    return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function digitsOf(value: string): string {
    return value.replace(/\D/g, "");
}

/**
 * Rejects review text that carries contact or delivery details. The caller
 * passes the private values attached to the order so the check is based on the
 * real data rather than a guess about what a phone number looks like.
 */
export function validateReviewBody(
    raw: unknown,
    privateValues: string[]
): { ok: true; body: string } | { ok: false; error: string } {
    if (typeof raw !== "string") {
        return { ok: false, error: "Write your feedback before submitting." };
    }
    const body = raw.trim().replace(/\s+\n/g, "\n");
    if (body.length < REVIEW_LIMITS.minimumBody) {
        return {
            ok: false,
            error: `Write at least ${REVIEW_LIMITS.minimumBody} characters so the feedback is useful.`
        };
    }
    if (body.length > REVIEW_LIMITS.body) {
        return { ok: false, error: `Feedback must be ${REVIEW_LIMITS.body} characters or fewer.` };
    }

    const normalizedBody = normalize(body);
    const bodyDigits = digitsOf(body);

    for (const value of privateValues) {
        if (!value) continue;
        const normalizedValue = normalize(value);
        if (normalizedValue.length >= 8 && normalizedBody.includes(normalizedValue)) {
            return {
                ok: false,
                error: "Remove delivery addresses and other private details from the review."
            };
        }
        const valueDigits = digitsOf(value);
        if (valueDigits.length >= 7 && bodyDigits.includes(valueDigits)) {
            return { ok: false, error: "Remove phone numbers from the review." };
        }
    }

    if (/\S+@\S+\.\S+/.test(body)) {
        return { ok: false, error: "Remove e-mail addresses from the review." };
    }
    const phoneLike = body.match(/\+?\d[\d\s()-]{7,}\d/g) ?? [];
    if (phoneLike.some((candidate) => digitsOf(candidate).length >= 9)) {
        return { ok: false, error: "Remove phone numbers from the review." };
    }

    return { ok: true, body };
}

export function validateReviewDraft(
    raw: unknown,
    direction: ReviewDirection,
    privateValues: string[]
): { ok: true; data: ReviewDraft } | { ok: false; error: string } {
    if (!raw || typeof raw !== "object") {
        return { ok: false, error: "Request body must be a JSON object." };
    }
    const body = raw as Record<string, unknown>;

    if (typeof body.orderId !== "string" || body.orderId.trim().length === 0) {
        return { ok: false, error: "Choose the order you are reviewing." };
    }
    if (typeof body.rating !== "number" || !Number.isInteger(body.rating) || body.rating < 1 || body.rating > 5) {
        return { ok: false, error: "Choose an overall rating from 1 to 5 stars." };
    }

    const allowedKeys = REVIEW_CATEGORIES[direction].map((item) => item.key);
    const rawCategories =
        body.categories && typeof body.categories === "object"
            ? (body.categories as Record<string, unknown>)
            : {};
    const categories: Record<string, number> = {};
    for (const key of allowedKeys) {
        const value = rawCategories[key];
        if (value === undefined) continue;
        if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) {
            return { ok: false, error: `The ${key} rating must be between 1 and 5 stars.` };
        }
        categories[key] = value;
    }
    const missing = allowedKeys.filter((key) => categories[key] === undefined);
    if (missing.length > 0) {
        return { ok: false, error: "Rate every category so the feedback is structured." };
    }

    const bodyResult = validateReviewBody(body.body, privateValues);
    if (!bodyResult.ok) return bodyResult;

    return {
        ok: true,
        data: {
            orderId: body.orderId.trim(),
            direction,
            rating: body.rating,
            categories,
            body: bodyResult.body
        }
    };
}

/** Public author/reviewee label. Full names never need to leave the server. */
export function publicDisplayName(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "Verified customer";
    if (parts.length === 1) return parts[0];
    const lastInitial = parts[parts.length - 1][0]?.toUpperCase() ?? "";
    return `${parts[0]} ${lastInitial}.`;
}

export function releaseDateFrom(createdAt: Date): Date {
    return new Date(createdAt.getTime() + DOUBLE_BLIND_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Cross-submission flips both reviews at once. The window release is evaluated
 * whenever reviews are read so a review cannot stay hidden just because no one
 * visited the page.
 */
export function publicationState(input: {
    createdAt: Date;
    publishedAt: Date | null;
    counterpartSubmitted: boolean;
    now?: Date;
}): { state: ReviewState; publishedAt: Date } | null {
    if (input.publishedAt) return null;
    const now = input.now ?? new Date();
    if (input.counterpartSubmitted || releaseDateFrom(input.createdAt) <= now) {
        return { state: "PUBLISHED", publishedAt: now };
    }
    return null;
}

export function counterpartDirection(direction: ReviewDirection): ReviewDirection {
    return direction === "BUYER_TO_SELLER" ? "SELLER_TO_BUYER" : "BUYER_TO_SELLER";
}

export function validateReport(raw: unknown): {
    ok: true;
    reason: string;
    detail: string | null;
} | { ok: false; error: string } {
    if (!raw || typeof raw !== "object") {
        return { ok: false, error: "Request body must be a JSON object." };
    }
    const body = raw as Record<string, unknown>;
    const reasons = ["ABUSIVE", "PRIVATE_INFO", "SPAM", "FALSE_CLAIM", "OTHER"] as const;
    if (typeof body.reason !== "string" || !(reasons as readonly string[]).includes(body.reason)) {
        return { ok: false, error: "Choose a reason for the report." };
    }
    const detailRaw = typeof body.detail === "string" ? body.detail.trim() : "";
    if (detailRaw.length > REVIEW_LIMITS.reportDetail) {
        return { ok: false, error: "The report detail is too long." };
    }
    if (body.reason === "OTHER" && detailRaw.length === 0) {
        return { ok: false, error: "Describe the problem when choosing 'other'." };
    }
    return { ok: true, reason: body.reason, detail: detailRaw || null };
}

export function validateReviewAppeal(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
    if (!raw || typeof raw !== "object") {
        return { ok: false, error: "Request body must be a JSON object." };
    }
    const body = raw as Record<string, unknown>;
    if (typeof body.reason !== "string") {
        return { ok: false, error: "Explain why the moderation decision should be reviewed." };
    }
    const reason = body.reason.trim();
    if (reason.length < 20) {
        return { ok: false, error: "Explain the appeal in at least 20 characters." };
    }
    if (reason.length > REVIEW_LIMITS.appeal) {
        return { ok: false, error: "The appeal text is too long." };
    }
    return { ok: true, reason };
}

export const REVIEW_STATE_LABELS: Record<ReviewState, string> = {
    PENDING: "Awaiting double-blind release",
    PUBLISHED: "Published",
    HIDDEN: "Hidden after report",
    REMOVED: "Removed by moderation"
};

export const REVIEW_REPORT_REASONS: Record<string, string> = {
    ABUSIVE: "Abusive language",
    PRIVATE_INFO: "Contains private information",
    SPAM: "Spam or advertising",
    FALSE_CLAIM: "Claim is not true",
    OTHER: "Other"
};