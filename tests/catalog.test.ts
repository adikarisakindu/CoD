import test from "node:test";
import assert from "node:assert/strict";
import {
    checkoutLinkAvailability,
    generateCheckoutToken,
    validateCheckoutLinkPayload,
    validateProductPayload
} from "../lib/catalog.ts";

const product = {
    name: "Linen shirt",
    description: "Relaxed fit, stone washed.",
    sku: "LS-001",
    imageUrl: "https://cdn.example.com/linen-shirt.jpg",
    unitPriceMinor: 620000,
    stockQuantity: 12,
    active: true
};

const link = {
    productId: "6f1c2a94-0000-4000-8000-000000000001",
    unitPriceMinor: 590000,
    deliveryFeeMinor: 45000,
    quantity: 2
};

test("product payloads are normalised and validated", () => {
    const valid = validateProductPayload(product);
    assert.equal(valid.ok, true);
    if (valid.ok) {
        assert.equal(valid.data.name, "Linen shirt");
        assert.equal(valid.data.sku, "LS-001");
        assert.equal(valid.data.unitPriceMinor, 620000);
        assert.equal(valid.data.active, true);
    }

    assert.equal(validateProductPayload({ ...product, name: "   " }).ok, false);
    assert.equal(validateProductPayload({ ...product, unitPriceMinor: 0 }).ok, false);
    assert.equal(validateProductPayload({ ...product, unitPriceMinor: 12.5 }).ok, false);
    assert.equal(validateProductPayload({ ...product, stockQuantity: -1 }).ok, false);
    assert.equal(validateProductPayload({ ...product, stockQuantity: 100_001 }).ok, false);
    assert.equal(validateProductPayload({ ...product, active: "yes" }).ok, false);
});

test("SKUs and image URLs cannot smuggle scripts or arbitrary values", () => {
    assert.equal(validateProductPayload({ ...product, sku: "has space" }).ok, false);
    assert.equal(validateProductPayload({ ...product, sku: "-starts-with-dash" }).ok, false);
    assert.equal(validateProductPayload({ ...product, sku: "x".repeat(41) }).ok, false);
    assert.equal(validateProductPayload({ ...product, sku: "" }).ok, true);
    assert.equal(validateProductPayload({ ...product, imageUrl: "javascript:alert(1)" }).ok, false);
    assert.equal(validateProductPayload({ ...product, imageUrl: "/products/linen.jpg" }).ok, true);
    assert.equal(validateProductPayload({ ...product, imageUrl: "" }).ok, true);
});

test("checkout links default to a single-unit reusable link", () => {
    const valid = validateCheckoutLinkPayload(link);
    assert.equal(valid.ok, true);
    if (valid.ok) {
        assert.equal(valid.data.quantity, 2);
        assert.equal(valid.data.deliveryFeeMinor, 45000);
        assert.equal(valid.data.singleUse, false);
        assert.equal(valid.data.maxUses, null);
        assert.equal(valid.data.active, true);
    }
});

test("single-use links ignore a usage limit and custom links accept one", () => {
    const single = validateCheckoutLinkPayload({ ...link, singleUse: true, maxUses: 5 });
    assert.equal(single.ok, true);
    if (single.ok) {
        assert.equal(single.data.singleUse, true);
        assert.equal(single.data.maxUses, null);
    }

    const capped = validateCheckoutLinkPayload({ ...link, maxUses: 3 });
    assert.equal(capped.ok, true);
    if (capped.ok) assert.equal(capped.data.maxUses, 3);

    assert.equal(validateCheckoutLinkPayload({ ...link, maxUses: 0 }).ok, false);
    assert.equal(validateCheckoutLinkPayload({ ...link, maxUses: 1001 }).ok, false);
});

test("link pricing, quantity and expiry are validated before creation", () => {
    assert.equal(validateCheckoutLinkPayload({ ...link, productId: "" }).ok, false);
    assert.equal(validateCheckoutLinkPayload({ ...link, unitPriceMinor: 0 }).ok, false);
    assert.equal(validateCheckoutLinkPayload({ ...link, deliveryFeeMinor: -1 }).ok, false);
    assert.equal(validateCheckoutLinkPayload({ ...link, quantity: 0 }).ok, false);
    assert.equal(validateCheckoutLinkPayload({ ...link, quantity: 21 }).ok, false);

    const past = new Date(Date.now() - 60_000).toISOString();
    assert.equal(validateCheckoutLinkPayload({ ...link, expiresAt: past }).ok, false);

    const future = new Date(Date.now() + 86_400_000).toISOString();
    const ok = validateCheckoutLinkPayload({ ...link, expiresAt: future });
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.data.expiresAt, future);

    assert.equal(validateCheckoutLinkPayload({ ...link, customerLabel: "x".repeat(81) }).ok, false);
    assert.equal(validateCheckoutLinkPayload({ ...link, note: "x".repeat(241) }).ok, false);
});

test("tokens are URL-safe, unique and long enough to be unguessable", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateCheckoutToken()));
    assert.equal(tokens.size, 200);
    for (const token of tokens) {
        assert.match(token, /^[A-Za-z0-9_-]{20,32}$/);
    }
});

test("link availability blocks inactive, expired, exhausted and out-of-stock links", () => {
    const base = {
        active: true,
        expiresAt: null as string | null,
        maxUses: null as number | null,
        usedCount: 0,
        productActive: true,
        availableStock: 5,
        requestedQuantity: 2
    };

    assert.deepEqual(checkoutLinkAvailability(base), { sellable: true, reason: null });
    assert.equal(checkoutLinkAvailability({ ...base, active: false }).sellable, false);
    assert.equal(checkoutLinkAvailability({ ...base, productActive: false }).sellable, false);
    assert.equal(
        checkoutLinkAvailability({ ...base, expiresAt: new Date(Date.now() - 1).toISOString() })
            .sellable,
        false
    );
    assert.equal(
        checkoutLinkAvailability({ ...base, maxUses: 2, usedCount: 2 }).sellable,
        false
    );
    assert.equal(
        checkoutLinkAvailability({ ...base, usedCount: 3, maxUses: null }).sellable,
        true
    );
    assert.equal(
        checkoutLinkAvailability({ ...base, availableStock: 1, requestedQuantity: 2 }).sellable,
        false
    );
});
