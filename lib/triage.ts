/**
 * Deterministic case triage.
 *
 * This is deliberately a transparent rule engine, not a machine-learning
 * model. It runs on the reported subject and remark at request time, so a
 * suggestion is always derived from the current case text instead of a value
 * that was stored once and could silently go stale.
 *
 * The output is advisory: it never writes attribution, state or ledger data.
 */
import type { ComplaintCategory } from "./complaints.ts";
import { COMPLAINT_CATEGORY_LABELS } from "./complaints.ts";
export type TriageTopic =
    | "ADDRESS_ISSUE"
    | "RECIPIENT_UNAVAILABLE"
    | "PARCEL_CONDITION"
    | "DELIVERY_DELAY"
    | "WRONG_ITEM"
    | "PAYMENT_DISCREPANCY"
    | "GENERAL_REVIEW";

export type TriageSignal = {
    phrase: string;
    label: string;
    weight: number;
};

export type TriageResult = {
    topic: TriageTopic;
    label: string;
    confidence: number;
    rationale: string;
    signals: string[];
    engine: "rules-v1";
};

type Rule = {
    topic: TriageTopic;
    label: string;
    signals: TriageSignal[];
};

const RULES: Rule[] = [
    {
        topic: "ADDRESS_ISSUE",
        label: "Address issue",
        signals: [
            { phrase: "address incomplete", label: "address incomplete", weight: 0.22 },
            { phrase: "incomplete address", label: "incomplete address", weight: 0.22 },
            { phrase: "landmark", label: "landmark", weight: 0.14 },
            { phrase: "wrong address", label: "wrong address", weight: 0.2 },
            { phrase: "address", label: "address", weight: 0.08 }
        ]
    },
    {
        topic: "RECIPIENT_UNAVAILABLE",
        label: "Recipient unavailable",
        signals: [
            { phrase: "not available", label: "not available", weight: 0.2 },
            { phrase: "unavailable", label: "unavailable", weight: 0.18 },
            { phrase: "no answer", label: "no answer", weight: 0.16 },
            { phrase: "nobody home", label: "nobody home", weight: 0.18 },
            { phrase: "contact before", label: "contact before attempt", weight: 0.12 }
        ]
    },
    {
        topic: "PARCEL_CONDITION",
        label: "Parcel condition",
        signals: [
            { phrase: "damaged", label: "damaged", weight: 0.22 },
            { phrase: "broken", label: "broken", weight: 0.2 },
            { phrase: "seal", label: "seal", weight: 0.16 },
            { phrase: "tampered", label: "tampered", weight: 0.2 },
            { phrase: "leaking", label: "leaking", weight: 0.18 }
        ]
    },
    {
        topic: "DELIVERY_DELAY",
        label: "Delivery delay",
        signals: [
            { phrase: "late", label: "late", weight: 0.16 },
            { phrase: "delay", label: "delay", weight: 0.18 },
            { phrase: "not delivered", label: "not delivered", weight: 0.18 },
            { phrase: "still waiting", label: "still waiting", weight: 0.16 }
        ]
    },
    {
        topic: "WRONG_ITEM",
        label: "Wrong item",
        signals: [
            { phrase: "wrong item", label: "wrong item", weight: 0.24 },
            { phrase: "different item", label: "different item", weight: 0.22 },
            { phrase: "not what i ordered", label: "not what I ordered", weight: 0.22 },
            { phrase: "missing item", label: "missing item", weight: 0.2 }
        ]
    },
    {
        topic: "PAYMENT_DISCREPANCY",
        label: "Payment discrepancy",
        signals: [
            { phrase: "overcharged", label: "overcharged", weight: 0.22 },
            { phrase: "paid twice", label: "paid twice", weight: 0.24 },
            { phrase: "amount", label: "amount", weight: 0.1 },
            { phrase: "cash", label: "cash", weight: 0.08 },
            { phrase: "receipt", label: "receipt", weight: 0.08 }
        ]
    }
];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function triageCase(input: {
    subject: string;
    remark: string;
    evidenceCount?: number;
}): TriageResult {
    const text = `${input.subject} ${input.remark}`.toLowerCase().replace(/\s+/g, " ").trim();
    const evidenceCount = Math.max(0, Math.min(20, Math.round(input.evidenceCount ?? 0)));

    let best: { rule: Rule; score: number; matched: TriageSignal[] } | null = null;

    for (const rule of RULES) {
        const matched: TriageSignal[] = [];
        // Only count each phrase once so repeated words cannot inflate confidence.
        for (const signal of rule.signals) {
            if (text.includes(signal.phrase)) matched.push(signal);
        }
        const score = matched.reduce((sum, signal) => sum + signal.weight, 0);
        if (score > 0 && (!best || score > best.score)) {
            best = { rule, score, matched };
        }
    }

    if (!best) {
        return {
            topic: "GENERAL_REVIEW",
            label: "Manual review",
            confidence: 0.35,
            rationale: `No standard signals were found in the reported text${evidenceCount > 0 ? ` and ${evidenceCount} evidence ${evidenceCount === 1 ? "file is" : "files are"} attached` : ""}. Route to a reviewer.`,
            signals: [],
            engine: "rules-v1"
        };
    }

    const confidence = clamp(0.42 + best.score + Math.min(evidenceCount, 3) * 0.02, 0.35, 0.94);
    const signalList = best.matched.map((signal) => signal.label);

    return {
        topic: best.rule.topic,
        label: best.rule.label,
        confidence: Math.round(confidence * 100) / 100,
        rationale: `Matched ${signalList.length} signal${signalList.length === 1 ? "" : "s"} in the reported text (${signalList.join(", ")}); ${evidenceCount} evidence ${evidenceCount === 1 ? "file" : "files"} attached.`,
        signals: signalList,
        engine: "rules-v1"
    };
}

/* ==========================================================================
   Complaint assistance
   ========================================================================== */

export type ComplaintAssist = {
    engine: "rules-v2";
    suggestion: {
        category: ComplaintCategory;
        label: string;
        confidence: number;
        rationale: string;
        signals: string[];
    };
    evidenceSummary: string;
    missingInformation: string[];
    reviewerChecklist: string[];
    disclaimer: string;
};

type ComplaintRule = { category: ComplaintCategory; signals: string[] };

const COMPLAINT_RULES: ComplaintRule[] = [
    {
        category: "NOT_RECEIVED",
        signals: ["not received", "never arrived", "did not arrive", "no delivery", "missing parcel"]
    },
    {
        category: "DAMAGED",
        signals: ["damaged", "broken", "cracked", "seal", "tampered", "leaking", "crushed"]
    },
    {
        category: "WRONG_ITEM",
        signals: ["wrong item", "different item", "not what i ordered", "wrong colour", "wrong color", "wrong size"]
    },
    {
        category: "MISSING_ITEM",
        signals: ["missing", "not in the box", "short shipment", "only one item"]
    },
    {
        category: "LATE_DELIVERY",
        signals: ["late", "delay", "still waiting", "stuck", "not delivered yet", "reschedule"]
    },
    {
        category: "PAYMENT_ISSUE",
        signals: ["overcharged", "paid twice", "change", "balance", "receipt", "cash", "amount"]
    },
    {
        category: "ADDRESS_PROBLEM",
        signals: ["address", "landmark", "postal code", "phone number", "contact number", "directions"]
    }
];

const DISCLAIMER =
    "Assistance only. This text is generated from complaint wording and attachments; it never assigns responsibility, applies a penalty or resolves the complaint.";

/**
 * Advisory complaint assistance for human reviewers.
 *
 * It reads the complaint and the shape of the thread (messages, evidence,
 * whether the other party responded) and returns a suggestion, an evidence
 * summary, the information that is still missing and a review checklist. The
 * return value is never persisted and never changes a complaint.
 */
export function assistComplaint(input: {
    text: string;
    messageCount: number;
    evidenceTypes: string[];
    hasCounterResponse: boolean;
    orderState: string;
}): ComplaintAssist {
    const text = input.text.toLowerCase().replace(/\s+/g, " ").trim();

    let best: { rule: ComplaintRule; matched: string[] } | null = null;
    for (const rule of COMPLAINT_RULES) {
        const matched = rule.signals.filter((signal) => text.includes(signal));
        if (matched.length > 0 && (!best || matched.length > best.matched.length)) {
            best = { rule, matched };
        }
    }

    const suggestion = best
        ? {
            category: best.rule.category,
            label: COMPLAINT_CATEGORY_LABELS[best.rule.category],
            confidence: Math.round(clamp(0.45 + best.matched.length * 0.12, 0.4, 0.9) * 100) / 100,
            rationale: `Wording matches ${best.matched.length} signal${best.matched.length === 1 ? "" : "s"} (${best.matched.join(", ")}).`,
            signals: best.matched
        }
        : {
            category: "OTHER" as ComplaintCategory,
            label: COMPLAINT_CATEGORY_LABELS.OTHER,
            confidence: 0.35,
            rationale: "No standard wording was recognised; route the complaint to a human without an automated category.",
            signals: []
        };

    const evidenceCount = input.evidenceTypes.length;
    const evidenceSummary =
        evidenceCount === 0
            ? `No evidence attached yet across ${input.messageCount} message${input.messageCount === 1 ? "" : "s"}.`
            : `${evidenceCount} evidence file${evidenceCount === 1 ? "" : "s"} (${[...new Set(input.evidenceTypes)].join(", ")}) across ${input.messageCount} message${input.messageCount === 1 ? "" : "s"}.`;

    const missingInformation: string[] = [];
    if (evidenceCount === 0) {
        missingInformation.push("No evidence has been attached by either party.");
    } else if (!input.evidenceTypes.some((type) => type.startsWith("image/"))) {
        missingInformation.push("No photo evidence is attached; only documents were uploaded.");
    }
    if (!input.hasCounterResponse) {
        missingInformation.push("The other party has not responded to the complaint yet.");
    }
    if (suggestion.category === "NOT_RECEIVED" && !["RETURNED", "DELIVERED"].includes(input.orderState)) {
        missingInformation.push("Courier proof of delivery or a failed-attempt note is not recorded on the order.");
    }
    if (suggestion.category === "PAYMENT_ISSUE") {
        missingInformation.push("Attach the cash receipt or the matching payout line for this waybill.");
    }
    if (suggestion.category === "DAMAGED" || suggestion.category === "MISSING_ITEM") {
        missingInformation.push("Confirm whether the seal was intact at handover and who opened the parcel.");
    }
    if (missingInformation.length === 0) {
        missingInformation.push("Nothing obvious is missing; still read both accounts before deciding.");
    }

    return {
        engine: "rules-v2",
        suggestion,
        evidenceSummary,
        missingInformation,
        reviewerChecklist: [
            "Read the buyer and seller accounts, including every counter-response.",
            "Compare evidence timestamps with the delivery and payment record.",
            "Attribute responsibility only from evidence: buyer, seller, courier or shared.",
            "Record a neutral resolution summary; the suggestion above is not evidence."
        ],
        disclaimer: DISCLAIMER
    };
}