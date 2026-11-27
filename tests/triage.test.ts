import test from "node:test";
import assert from "node:assert/strict";
import { triageCase } from "../lib/triage.ts";

test("triage picks the strongest topic from the reported text", () => {
    const result = triageCase({
        subject: "Address issue",
        remark: "The address is incomplete and the landmark is missing.",
        evidenceCount: 2
    });
    assert.equal(result.topic, "ADDRESS_ISSUE");
    assert.equal(result.label, "Address issue");
    assert.equal(result.engine, "rules-v1");
    assert.ok(result.confidence > 0.35 && result.confidence <= 0.94);
    assert.ok(result.signals.includes("landmark"));
    assert.ok(result.signals.includes("address"));
});

test("recipient availability and evidence are reflected without inflating confidence", () => {
    const result = triageCase({
        subject: "Second attempt",
        remark: "Customer was not available, nobody home and no answer at the gate.",
        evidenceCount: 1
    });
    assert.equal(result.topic, "RECIPIENT_UNAVAILABLE");
    assert.ok(result.confidence <= 0.94);
    assert.ok(result.confidence >= 0.42);
});

test("parcel condition, delay, wrong item and payment rules are reachable", () => {
    assert.equal(
        triageCase({ subject: "Parcel", remark: "The seal was broken and the box was damaged." }).topic,
        "PARCEL_CONDITION"
    );
    assert.equal(
        triageCase({ subject: "Late delivery", remark: "Still waiting, the parcel is very late." }).topic,
        "DELIVERY_DELAY"
    );
    assert.equal(
        triageCase({ subject: "Order", remark: "I received the wrong item, not what i ordered." }).topic,
        "WRONG_ITEM"
    );
    assert.equal(
        triageCase({ subject: "Cash", remark: "I was overcharged and paid twice on the same receipt." }).topic,
        "PAYMENT_DISCREPANCY"
    );
});

test("no matched signals routes to manual review with a bounded confidence", () => {
    const result = triageCase({
        subject: "Question",
        remark: "Please call me when convenient.",
        evidenceCount: 4
    });
    assert.equal(result.topic, "GENERAL_REVIEW");
    assert.equal(result.confidence, 0.35);
    assert.deepEqual(result.signals, []);
    assert.match(result.rationale, /4 evidence files/i);
});

test("triage is deterministic and evidence raises confidence by a bounded amount", () => {
    const withoutEvidence = triageCase({ subject: "Damaged", remark: "The parcel was damaged.", evidenceCount: 0 });
    const withEvidence = triageCase({ subject: "Damaged", remark: "The parcel was damaged.", evidenceCount: 3 });
    const repeated = triageCase({ subject: "Damaged", remark: "The parcel was damaged.", evidenceCount: 0 });

    assert.deepEqual(repeated, withoutEvidence);
    assert.ok(withEvidence.confidence > withoutEvidence.confidence);
    assert.ok(withEvidence.confidence <= 0.94);
});

test("repeated words do not double count a signal", () => {
    const once = triageCase({ subject: "Damaged", remark: "damaged", evidenceCount: 0 });
    const twice = triageCase({ subject: "Damaged", remark: "damaged damaged damaged", evidenceCount: 0 });
    assert.equal(twice.confidence, once.confidence);
    assert.deepEqual(twice.signals, once.signals);
});
