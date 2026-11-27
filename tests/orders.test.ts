import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateOrderTotalsMinor,
  resolveOrderTransition,
  validateCreateOrderPayload,
  validateOrderItemsInput
} from "../lib/domain.ts";

test("calculateOrderTotalsMinor computes exact integer minor totals", () => {
  const result = calculateOrderTotalsMinor(
    [
      { unitPriceMinor: 1290000, quantity: 2 },
      { unitPriceMinor: 435000, quantity: 1 }
    ],
    25000
  );

  assert.equal(result.itemsTotalMinor, "3015000");
  assert.equal(result.deliveryFeeMinor, "25000");
  assert.equal(result.totalMinor, "3040000");
  assert.equal(result.totalLkr, 30400);
});

test("calculateOrderTotalsMinor rejects invalid quantities or negative prices", () => {
  assert.throws(
    () => calculateOrderTotalsMinor([{ unitPriceMinor: 1000, quantity: 0 }], 0),
    /between 1 and 20/
  );
  assert.throws(
    () => calculateOrderTotalsMinor([{ unitPriceMinor: 1000, quantity: 21 }], 0),
    /between 1 and 20/
  );
  assert.throws(
    () => calculateOrderTotalsMinor([{ unitPriceMinor: -100, quantity: 1 }], 0),
    /non-negative integer/
  );
  assert.throws(
    () => calculateOrderTotalsMinor([{ unitPriceMinor: 1000, quantity: 1 }], -1),
    /non-negative integer/
  );
});

test("resolveOrderTransition allows valid transitions and blocks invalid ones", () => {
  assert.deepEqual(resolveOrderTransition("CONFIRMED", "approve"), {
    ok: true,
    nextState: "APPROVED"
  });
  assert.deepEqual(resolveOrderTransition("ATTEMPT_FAILED", "reattempt"), {
    ok: true,
    nextState: "DISPATCHED"
  });

  const invalidDelivered = resolveOrderTransition("DELIVERED", "approve");
  assert.equal(invalidDelivered.ok, false);
  if (!invalidDelivered.ok) {
    assert.equal(invalidDelivered.status, 409);
  }

  const invalidReturned = resolveOrderTransition("RETURNED", "reattempt");
  assert.equal(invalidReturned.ok, false);
  if (!invalidReturned.ok) {
    assert.equal(invalidReturned.status, 409);
  }

  assert.deepEqual(resolveOrderTransition("READY_FOR_DISPATCH", "dispatch"), {
    ok: true,
    nextState: "DISPATCHED"
  });
  assert.deepEqual(resolveOrderTransition("OUT_FOR_DELIVERY", "mark_delivered"), {
    ok: true,
    nextState: "DELIVERED"
  });
  assert.deepEqual(resolveOrderTransition("RETURN_IN_TRANSIT", "confirm_return"), {
    ok: true,
    nextState: "RETURNED"
  });

  // A merchant or buyer may cancel while the parcel has not left the store.
  assert.deepEqual(resolveOrderTransition("CONFIRMED", "cancel"), {
    ok: true,
    nextState: "CANCELLED"
  });
  assert.deepEqual(resolveOrderTransition("READY_FOR_DISPATCH", "cancel"), {
    ok: true,
    nextState: "CANCELLED"
  });

  // Dispatching directly from CONFIRMED skips packing and is refused.
  const earlyDispatch = resolveOrderTransition("CONFIRMED", "dispatch");
  assert.equal(earlyDispatch.ok, false);
  if (!earlyDispatch.ok) {
    assert.equal(earlyDispatch.status, 409);
  }

  const unknownAction = resolveOrderTransition("CONFIRMED", "teleport");
  assert.equal(unknownAction.ok, false);
  if (!unknownAction.ok) {
    assert.equal(unknownAction.status, 400);
  }
});

test("validateOrderItemsInput validates itemName and integer quantity", () => {
  const emptyName = validateOrderItemsInput([{ itemName: "   ", quantity: 1 }]);
  assert.equal(emptyName.ok, false);

  const floatQty = validateOrderItemsInput([{ itemName: "Wireless earbuds", quantity: 1.5 }]);
  assert.equal(floatQty.ok, false);

  const outOfRange = validateOrderItemsInput([{ itemName: "Wireless earbuds", quantity: 25 }]);
  assert.equal(outOfRange.ok, false);

  const valid = validateOrderItemsInput([{ itemName: " Wireless earbuds ", quantity: 2 }]);
  assert.deepEqual(valid, {
    ok: true,
    items: [{ itemName: "Wireless earbuds", quantity: 2 }]
  });
});

test("validateCreateOrderPayload accepts token mode and direct items mode", () => {
  const tokenOrder = validateCreateOrderPayload({
    token: "demo",
    quantity: 2,
    buyerName: "Nadeesha Perera",
    buyerPhone: "+94 77 234 8891",
    address: {
      line1: "No. 18, Flower Road",
      city: "Colombo 05",
      district: "Colombo"
    }
  });
  assert.equal(tokenOrder.ok, true);
  if (tokenOrder.ok) {
    assert.equal(tokenOrder.data.token, "demo");
    assert.equal(tokenOrder.data.quantity, 2);
  }

  const missingAddress = validateCreateOrderPayload({
    token: "demo",
    buyerName: "Nadeesha Perera",
    buyerPhone: "+94 77 234 8891",
    address: { line1: "", city: "Colombo 05" }
  });
  assert.equal(missingAddress.ok, false);
});
