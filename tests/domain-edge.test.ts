import test from "node:test";
import assert from "node:assert/strict";
import {
    canPerformOrderAction,
    validateCreateOrderPayload,
    validateIdempotencyKey,
    validateOrderItemsInput,
    validateVerificationCode
} from "../lib/domain.ts";

const basePayload = {
    token: "demo",
    quantity: 1,
    buyerName: "Nadeesha Perera",
    buyerPhone: "+94 77 234 8891",
    address: { line1: "No. 18, Flower Road", city: "Colombo 05", district: "Colombo" }
};

test("buyer and address fields enforce server-side length and format limits", () => {
    const longName = validateCreateOrderPayload({ ...basePayload, buyerName: "a".repeat(81) });
    assert.equal(longName.ok, false);

    const shortPhone = validateCreateOrderPayload({ ...basePayload, buyerPhone: "12345" });
    assert.equal(shortPhone.ok, false);

    const longPhone = validateCreateOrderPayload({ ...basePayload, buyerPhone: "1".repeat(16) });
    assert.equal(longPhone.ok, false);

    const longLine = validateCreateOrderPayload({
        ...basePayload,
        address: { ...basePayload.address, line1: "x".repeat(161) }
    });
    assert.equal(longLine.ok, false);

    const longCity = validateCreateOrderPayload({
        ...basePayload,
        address: { ...basePayload.address, city: "c".repeat(81) }
    });
    assert.equal(longCity.ok, false);
});

test("token quantity must be an integer between 1 and 20", () => {
    assert.equal(validateCreateOrderPayload({ ...basePayload, quantity: 0 }).ok, false);
    assert.equal(validateCreateOrderPayload({ ...basePayload, quantity: 21 }).ok, false);
    assert.equal(validateCreateOrderPayload({ ...basePayload, quantity: 1.5 }).ok, false);
    assert.equal(validateCreateOrderPayload({ ...basePayload, quantity: 20 }).ok, true);
});

test("item lines are capped and item names are bounded", () => {
    const tooMany = validateOrderItemsInput(
        Array.from({ length: 21 }, (_, index) => ({ itemName: `Item ${index}`, quantity: 1 }))
    );
    assert.equal(tooMany.ok, false);

    const longName = validateOrderItemsInput([{ itemName: "x".repeat(121), quantity: 1 }]);
    assert.equal(longName.ok, false);

    const nonObject = validateOrderItemsInput(["Wireless earbuds"]);
    assert.equal(nonObject.ok, false);
});

test("client retry keys are URL-safe and bounded", () => {
    assert.deepEqual(validateIdempotencyKey(undefined), { ok: true, key: null });
    assert.deepEqual(validateIdempotencyKey(""), { ok: true, key: null });
    assert.equal(validateIdempotencyKey("short").ok, false);
    assert.equal(validateIdempotencyKey("contains spaces and more").ok, false);
    assert.equal(validateIdempotencyKey("x".repeat(81)).ok, false);
    assert.deepEqual(validateIdempotencyKey("checkout-abc_123"), {
        ok: true,
        key: "checkout-abc_123"
    });
});

test("a valid clientRequestId is preserved on the validated payload", () => {
    const result = validateCreateOrderPayload({
        ...basePayload,
        clientRequestId: "checkout-1234-5678"
    });
    assert.equal(result.ok, true);
    if (result.ok) {
        assert.equal(result.data.clientRequestId, "checkout-1234-5678");
    }
});

test("verification codes are exactly six digits", () => {
    assert.equal(validateVerificationCode("123456").ok, true);
    assert.equal(validateVerificationCode("12345").ok, false);
    assert.equal(validateVerificationCode("1234567").ok, false);
    assert.equal(validateVerificationCode("12a456").ok, false);
    assert.equal(validateVerificationCode(123456).ok, false);
});

test("order actions are role-scoped on the server", () => {
    assert.equal(canPerformOrderAction("merchant", "approve"), true);
    assert.equal(canPerformOrderAction("merchant", "reattempt"), true);
    assert.equal(canPerformOrderAction("merchant", "dispatch"), true);
    assert.equal(canPerformOrderAction("merchant", "cancel"), true);
    assert.equal(canPerformOrderAction("merchant", "request_return"), true);

    // Buyers recover their own parcels but cannot approve, dispatch or cancel.
    assert.equal(canPerformOrderAction("buyer", "reattempt"), false);
    assert.equal(canPerformOrderAction("buyer", "request_redelivery"), true);
    assert.equal(canPerformOrderAction("buyer", "request_return"), true);
    assert.equal(canPerformOrderAction("buyer", "cancel"), true);
    assert.equal(canPerformOrderAction("buyer", "approve"), false);
    assert.equal(canPerformOrderAction("buyer", "dispatch"), false);

    assert.equal(canPerformOrderAction("finance", "approve"), false);
    assert.equal(canPerformOrderAction("admin", "reattempt"), false);
    assert.equal(canPerformOrderAction("merchant", "teleport"), false);
});
