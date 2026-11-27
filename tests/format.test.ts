import test from "node:test";
import assert from "node:assert/strict";
import { money, payoutTone, percent, signedMoney } from "../lib/format.ts";

test("money renders two decimals and treats non-finite input as zero", () => {
    assert.equal(money(12650), "Rs. 12,650.00");
    assert.equal(money(0), "Rs. 0.00");
    assert.equal(money(Number.NaN), "Rs. 0.00");
});

test("signed money distinguishes gains, losses and exact zero", () => {
    assert.equal(signedMoney(0), "Rs. 0.00");
    assert.equal(signedMoney(-600), "\u2212Rs. 600.00");
    assert.equal(signedMoney(600), "+Rs. 600.00");
});

test("percent keeps one decimal by default", () => {
    assert.equal(percent(40), "40.0%");
    assert.equal(percent(33.333, 0), "33%");
});

test("overpaid payouts use the danger tone", () => {
    assert.equal(payoutTone("OVERPAID"), "danger");
    assert.equal(payoutTone("SHORT"), "warn");
    assert.equal(payoutTone("MATCHED"), "ok");
});
