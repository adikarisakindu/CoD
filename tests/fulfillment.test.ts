import test from "node:test";
import assert from "node:assert/strict";
import {
    availableOrderActions,
    inventoryEffect,
    inventoryStateAfter,
    paymentEffect,
    resolveOrderTransition,
    validateActionDetails,
    actionRule
} from "../lib/fulfillment.ts";

const HAPPY_PATH = [
    ["CONFIRMED", "approve", "APPROVED"],
    ["APPROVED", "start_packing", "PACKING"],
    ["PACKING", "mark_ready", "READY_FOR_DISPATCH"],
    ["READY_FOR_DISPATCH", "dispatch", "DISPATCHED"],
    ["DISPATCHED", "mark_in_transit", "IN_TRANSIT"],
    ["IN_TRANSIT", "mark_out_for_delivery", "OUT_FOR_DELIVERY"],
    ["OUT_FOR_DELIVERY", "mark_delivered", "DELIVERED"]
] as const;

test("the operational happy path is a connected chain of transitions", () => {
    for (const [from, action, to] of HAPPY_PATH) {
        assert.deepEqual(resolveOrderTransition(from, action), { ok: true, nextState: to });
    }
});

test("dispatch may jump straight to delivered but cannot skip packing", () => {
    assert.deepEqual(resolveOrderTransition("DISPATCHED", "mark_delivered"), {
        ok: true,
        nextState: "DELIVERED"
    });
    const early = resolveOrderTransition("APPROVED", "dispatch");
    assert.equal(early.ok, false);
    if (!early.ok) assert.equal(early.status, 409);
});

test("failed attempts, redelivery and returns form a recovery branch", () => {
    assert.deepEqual(resolveOrderTransition("OUT_FOR_DELIVERY", "mark_attempt_failed"), {
        ok: true,
        nextState: "ATTEMPT_FAILED"
    });
    assert.deepEqual(resolveOrderTransition("ATTEMPT_FAILED", "request_redelivery"), {
        ok: true,
        nextState: "READY_FOR_DISPATCH"
    });
    assert.deepEqual(resolveOrderTransition("ATTEMPT_FAILED", "reattempt"), {
        ok: true,
        nextState: "DISPATCHED"
    });
    assert.deepEqual(resolveOrderTransition("DELIVERED", "request_return"), {
        ok: true,
        nextState: "RETURN_REQUESTED"
    });
    assert.deepEqual(resolveOrderTransition("RETURN_REQUESTED", "start_return"), {
        ok: true,
        nextState: "RETURN_IN_TRANSIT"
    });
    assert.deepEqual(resolveOrderTransition("RETURN_IN_TRANSIT", "confirm_return"), {
        ok: true,
        nextState: "RETURNED"
    });
});

test("contextual actions match role and state and nothing else", () => {
    const merchantAtReady = availableOrderActions("merchant", "READY_FOR_DISPATCH").map(
        (rule) => rule.action
    );
    assert.deepEqual(merchantAtReady.sort(), ["cancel", "dispatch"]);

    const merchantAtConfirmed = availableOrderActions("merchant", "CONFIRMED").map(
        (rule) => rule.action
    );
    assert.deepEqual(merchantAtConfirmed.sort(), ["approve", "cancel", "reject"]);

    const buyerAtConfirmed = availableOrderActions("buyer", "CONFIRMED").map(
        (rule) => rule.action
    );
    assert.deepEqual(buyerAtConfirmed, ["cancel"]);
    assert.deepEqual(
        availableOrderActions("buyer", "APPROVED").map((rule) => rule.action),
        ["cancel"]
    );
    // Once the parcel has left the store the buyer can no longer cancel it.
    assert.deepEqual(availableOrderActions("buyer", "DISPATCHED"), []);
    assert.deepEqual(availableOrderActions("finance", "DELIVERED"), []);
    assert.deepEqual(availableOrderActions("admin", "DELIVERED"), []);
});

test("dispatch evidence is mandatory and validated server-side", () => {
    const dispatch = actionRule("dispatch");
    assert.ok(dispatch);

    const missing = validateActionDetails(dispatch, {});
    assert.equal(missing.ok, false);

    const badCourier = validateActionDetails(dispatch, { courier: " ", waybill: "WB-1001" });
    assert.equal(badCourier.ok, false);

    const badWaybill = validateActionDetails(dispatch, { courier: "Pronto", waybill: "x y" });
    assert.equal(badWaybill.ok, false);

    const futureDate = validateActionDetails(dispatch, {
        courier: "Pronto",
        waybill: "WB-1001",
        dispatchedAt: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString()
    });
    assert.equal(futureDate.ok, false);

    const negativeCharge = validateActionDetails(dispatch, {
        courier: "Pronto",
        waybill: "WB-1001",
        courierChargeMinor: -1
    });
    assert.equal(negativeCharge.ok, false);

    const valid = validateActionDetails(dispatch, {
        courier: "Pronto",
        waybill: "WB-1001",
        courierChargeMinor: 45000,
        dispatchedAt: "2026-11-20T09:00:00.000Z"
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
        assert.equal(valid.details.courier, "Pronto");
        assert.equal(valid.details.waybill, "WB-1001");
        assert.equal(valid.details.courierChargeMinor, 45000);
        assert.equal(valid.details.dispatchedAt, "2026-11-20T09:00:00.000Z");
    }
});

test("adverse transitions demand a written reason", () => {
    const reject = actionRule("reject");
    const cancel = actionRule("cancel");
    const failed = actionRule("mark_attempt_failed");
    const requestReturn = actionRule("request_return");
    assert.ok(reject && cancel && failed && requestReturn);

    for (const rule of [reject, cancel, failed, requestReturn]) {
        const noReason = validateActionDetails(rule, {});
        assert.equal(noReason.ok, false, `${rule.action} must require a reason`);
        const shortReason = validateActionDetails(rule, { reason: "n" });
        assert.equal(shortReason.ok, false, `${rule.action} must require a longer reason`);
        const ok = validateActionDetails(rule, { reason: "Customer unreachable on the phone." });
        assert.equal(ok.ok, true, `${rule.action} must accept a written reason`);
    }

    const approve = actionRule("approve");
    assert.ok(approve);
    assert.deepEqual(validateActionDetails(approve, {}), {
        ok: true,
        details: {
            reason: null,
            courier: null,
            waybill: null,
            courierChargeMinor: null,
            dispatchedAt: null,
            note: null
        }
    });
});

test("inventory moves only at the transitions that change physical stock", () => {
    assert.equal(inventoryEffect("READY_FOR_DISPATCH", "DISPATCHED"), "consume");
    assert.equal(inventoryEffect("CONFIRMED", "CANCELLED"), "release");
    assert.equal(inventoryEffect("APPROVED", "REJECTED"), "release");
    assert.equal(inventoryEffect("RETURN_IN_TRANSIT", "RETURNED"), "restore");
    assert.equal(inventoryEffect("DISPATCHED", "IN_TRANSIT"), "none");
    assert.equal(inventoryEffect("OUT_FOR_DELIVERY", "DELIVERED"), "none");
    assert.equal(inventoryEffect("DELIVERED", "RETURN_REQUESTED"), "none");

    assert.equal(inventoryStateAfter("consume", "DISPATCHED"), "DISPATCHED");
    assert.equal(inventoryStateAfter("release", "CANCELLED"), "RELEASED");
    assert.equal(inventoryStateAfter("restore", "RETURNED"), "RETURNED");
    assert.equal(inventoryStateAfter("none", "OUT_FOR_DELIVERY"), "NONE");
    // Approval and packing carry the reservation forward so dispatch can consume it.
    assert.equal(inventoryStateAfter("none", "APPROVED", "RESERVED"), "RESERVED");
    assert.equal(inventoryStateAfter("none", "PACKING", "RESERVED"), "RESERVED");
    assert.equal(inventoryStateAfter("none", "READY_FOR_DISPATCH", "RESERVED"), "RESERVED");
    assert.equal(inventoryStateAfter("consume", "DISPATCHED", "RESERVED"), "DISPATCHED");
});

test("payment and reconciliation dimensions follow delivery and returns", () => {
    assert.equal(paymentEffect("DELIVERED"), "COLLECTED");
    assert.equal(paymentEffect("RETURNED"), "REFUND_DUE");
    assert.equal(paymentEffect("DISPATCHED"), null);
    assert.equal(paymentEffect("CANCELLED"), null);
});
