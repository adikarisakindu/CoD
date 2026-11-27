import test from "node:test";
import assert from "node:assert/strict";
import {
    COMPLAINT_CATEGORIES,
    complaintAccess,
    isDisputableOrderState,
    responsibilityToAttribution,
    stateAfterReply,
    validateAppealReason,
    validateComplaintDraft,
    validateMessageBody,
    validateResolution
} from "../lib/complaints.ts";
import { assistComplaint } from "../lib/triage.ts";

const validDraft = {
    orderId: "COD-1048",
    category: "DAMAGED",
    description: "The parcel seal was broken and the inner box was crushed on arrival.",
    desiredOutcome: "REPLACEMENT",
    severity: "HIGH"
};

test("a complaint draft is normalised and defaults to medium severity", () => {
    const result = validateComplaintDraft({ ...validDraft, severity: undefined });
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.data.severity, "MEDIUM");
    assert.equal(result.data.orderId, "COD-1048");
    assert.ok(result.data.subject?.includes("Parcel damaged"));
});

test("complaint drafts reject short text, unknown categories and bad outcomes", () => {
    const short = validateComplaintDraft({ ...validDraft, description: "broken" });
    assert.equal(short.ok, false);

    const category = validateComplaintDraft({ ...validDraft, category: "BROKEN_THING" });
    assert.equal(category.ok, false);

    const outcome = validateComplaintDraft({ ...validDraft, desiredOutcome: "MONEY" });
    assert.equal(outcome.ok, false);

    const longText = validateComplaintDraft({ ...validDraft, description: "x".repeat(1501) });
    assert.equal(longText.ok, false);

    for (const value of COMPLAINT_CATEGORIES) {
        assert.ok(validateComplaintDraft({ ...validDraft, category: value }).ok, value);
    }
});

test("every order state can be disputed but an unknown state cannot", () => {
    for (const state of ["CONFIRMED", "APPROVED", "DISPATCHED", "ATTEMPT_FAILED", "DELIVERED", "RETURNED"]) {
        assert.equal(isDisputableOrderState(state), true, state);
    }
    assert.equal(isDisputableOrderState("ARCHIVED"), false);
});

test("messages and appeals have explicit length rules", () => {
    assert.equal(validateMessageBody("   ").ok, false);
    assert.equal(validateMessageBody("Here is the counter evidence.").ok, true);
    assert.equal(validateMessageBody("x".repeat(2001)).ok, false);
    assert.equal(validateAppealReason("too short").ok, false);
    assert.equal(validateAppealReason("The courier note contradicts the decision.").ok, true);
});

test("a resolution needs an attribution and a neutral summary", () => {
    const missing = validateResolution({ responsibility: "SELLER_RELATED", summary: "done" });
    assert.equal(missing.ok, false);
    const bad = validateResolution({ responsibility: "BLAME_BUYER", summary: "x".repeat(30) });
    assert.equal(bad.ok, false);
    const good = validateResolution({
        responsibility: "COURIER_RELATED",
        summary: "Courier scan shows the parcel left the depot after the promised window."
    });
    assert.ok(good.ok);
    if (good.ok) assert.equal(good.responsibility, "COURIER_RELATED");
});

test("a counterpart reply moves an open thread into review exactly once", () => {
    assert.equal(stateAfterReply("OPEN", "seller", "buyer"), "IN_REVIEW");
    assert.equal(stateAfterReply("OPEN", "buyer", "buyer"), "OPEN");
    assert.equal(stateAfterReply("IN_REVIEW", "seller", "buyer"), "IN_REVIEW");
    assert.equal(stateAfterReply("APPEALED", "seller", "buyer"), "APPEALED");
    assert.equal(stateAfterReply("RESOLVED", "seller", "buyer"), "RESOLVED");
    assert.equal(responsibilityToAttribution("UNRESOLVED"), "UNKNOWN");
    assert.equal(responsibilityToAttribution("SHARED"), "SHARED");
});

test("access rules separate parties, reporters and independent administrators", () => {
    const open = complaintAccess({
        role: "buyer",
        isParty: true,
        state: "OPEN",
        reporterRole: "buyer",
        hasOpenAppeal: false
    });
    assert.deepEqual(open, {
        canView: true,
        canReply: true,
        canResolve: false,
        canAppeal: false,
        canWithdraw: true
    });

    const admin = complaintAccess({
        role: "admin",
        isParty: false,
        state: "IN_REVIEW",
        reporterRole: "buyer",
        hasOpenAppeal: false
    });
    assert.equal(admin.canResolve, true);
    assert.equal(admin.canWithdraw, false);
    assert.equal(admin.canAppeal, false);

    const sellerOnBuyerThread = complaintAccess({
        role: "merchant",
        isParty: true,
        state: "RESOLVED",
        reporterRole: "buyer",
        hasOpenAppeal: false
    });
    assert.equal(sellerOnBuyerThread.canAppeal, true);
    assert.equal(sellerOnBuyerThread.canWithdraw, false);

    const finance = complaintAccess({
        role: "finance",
        isParty: false,
        state: "OPEN",
        reporterRole: "seller",
        hasOpenAppeal: false
    });
    assert.equal(finance.canView, false);
});

test("AI assistance suggests a category and never assigns blame", () => {
    const assist = assistComplaint({
        text: "The package arrived damaged, the seal was broken and the box was crushed.",
        messageCount: 2,
        evidenceTypes: [],
        hasCounterResponse: false,
        orderState: "DELIVERED"
    });

    assert.equal(assist.engine, "rules-v2");
    assert.equal(assist.suggestion.category, "DAMAGED");
    assert.ok(assist.suggestion.confidence > 0.35 && assist.suggestion.confidence <= 0.9);
    assert.ok(assist.missingInformation.some((item) => /evidence/i.test(item)));
    assert.ok(assist.missingInformation.some((item) => /responded/i.test(item)));
    assert.ok(assist.reviewerChecklist.length >= 3);
    assert.match(assist.disclaimer, /never assigns responsibility/i);

    // The result must not carry any responsibility or resolution field.
    assert.equal("responsibility" in assist, false);
    assert.equal("resolution" in assist, false);

    const unknown = assistComplaint({
        text: "Something is not right with this purchase overall.",
        messageCount: 1,
        evidenceTypes: ["image/png"],
        hasCounterResponse: true,
        orderState: "DELIVERED"
    });
    assert.equal(unknown.suggestion.category, "OTHER");
    assert.equal(unknown.suggestion.confidence, 0.35);
});