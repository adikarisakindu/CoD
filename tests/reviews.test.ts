import test from "node:test";
import assert from "node:assert/strict";
import {
    DOUBLE_BLIND_WINDOW_DAYS,
    counterpartDirection,
    directionForParty,
    publicDisplayName,
    publicationState,
    releaseDateFrom,
    validateReport,
    validateReviewAppeal,
    validateReviewBody,
    validateReviewDraft
} from "../lib/reviews.ts";

const privateValues = ["+94 77 234 8891", "No. 18, Flower Road, Colombo 05"];

const draft = {
    orderId: "COD-1042",
    rating: 5,
    categories: {
        itemAccuracy: 5,
        communication: 4,
        deliveryCare: 5,
        valueForMoney: 4
    },
    body: "Parcel arrived sealed and exactly as described. The courier called ahead."
};

test("review drafts require every category rating", () => {
    assert.ok(validateReviewDraft(draft, "BUYER_TO_SELLER", privateValues).ok);

    const missing = validateReviewDraft(
        { ...draft, categories: { itemAccuracy: 5 } },
        "BUYER_TO_SELLER",
        privateValues
    );
    assert.equal(missing.ok, false);

    const badRating = validateReviewDraft({ ...draft, rating: 6 }, "BUYER_TO_SELLER", privateValues);
    assert.equal(badRating.ok, false);

    const short = validateReviewDraft({ ...draft, body: "Good." }, "BUYER_TO_SELLER", privateValues);
    assert.equal(short.ok, false);
});

test("seller feedback uses its own category set", () => {
    const sellerDraft = {
        orderId: "COD-1042",
        rating: 4,
        categories: {
            communication: 4,
            addressClarity: 5,
            availability: 4,
            paymentReadiness: 5
        },
        body: "Buyer answered the phone and had the cash ready at handover."
    };
    const ok = validateReviewDraft(sellerDraft, "SELLER_TO_BUYER", privateValues);
    assert.ok(ok.ok);

    const wrongCategories = validateReviewDraft(sellerDraft, "BUYER_TO_SELLER", privateValues);
    assert.equal(wrongCategories.ok, false);
    assert.equal(directionForParty("buyer"), "BUYER_TO_SELLER");
    assert.equal(directionForParty("merchant"), "SELLER_TO_BUYER");
    assert.equal(directionForParty("admin"), null);
});

test("private order details cannot be written into a review", () => {
    const phone = validateReviewBody("Call me on 0772348891 to discuss this delivery.", privateValues);
    assert.equal(phone.ok, false);

    const spacedPhone = validateReviewBody("My number is +94 77 234 8891, ask for me.", privateValues);
    assert.equal(spacedPhone.ok, false);

    const address = validateReviewBody("I live at No. 18, Flower Road, Colombo 05 and nobody came.", privateValues);
    assert.equal(address.ok, false);

    const email = validateReviewBody("Write to nadeesha@example.com about the parcel please.", []);
    assert.equal(email.ok, false);

    const clean = validateReviewBody("Parcel arrived sealed and exactly as described.", privateValues);
    assert.ok(clean.ok);
});

test("public labels keep the first name and only the last initial", () => {
    assert.equal(publicDisplayName("Nadeesha Perera"), "Nadeesha P.");
    assert.equal(publicDisplayName("Nadeesha"), "Nadeesha");
    assert.equal(publicDisplayName("  "), "Verified customer");
});

test("double-blind publication waits for the counterpart or the window", () => {
    const createdAt = new Date("2026-11-01T10:00:00Z");
    const releaseAt = releaseDateFrom(createdAt);
    assert.equal(
        Math.round((releaseAt.getTime() - createdAt.getTime()) / (24 * 60 * 60 * 1000)),
        DOUBLE_BLIND_WINDOW_DAYS
    );

    const early = publicationState({
        createdAt,
        publishedAt: null,
        counterpartSubmitted: false,
        now: new Date("2026-11-05T10:00:00Z")
    });
    assert.equal(early, null);

    const crossSubmitted = publicationState({
        createdAt,
        publishedAt: null,
        counterpartSubmitted: true,
        now: new Date("2026-11-02T10:00:00Z")
    });
    assert.ok(crossSubmitted);
    assert.equal(crossSubmitted?.state, "PUBLISHED");

    const expired = publicationState({
        createdAt,
        publishedAt: null,
        counterpartSubmitted: false,
        now: new Date("2026-11-16T10:00:00Z")
    });
    assert.ok(expired);
    assert.equal(expired?.state, "PUBLISHED");

    const already = publicationState({
        createdAt,
        publishedAt: new Date("2026-11-02T10:00:00Z"),
        counterpartSubmitted: true
    });
    assert.equal(already, null);

    assert.equal(counterpartDirection("BUYER_TO_SELLER"), "SELLER_TO_BUYER");
    assert.equal(counterpartDirection("SELLER_TO_BUYER"), "BUYER_TO_SELLER");
});

test("reports and review appeals are validated", () => {
    assert.equal(validateReport({ reason: "OTHER" }).ok, false);
    assert.ok(validateReport({ reason: "ABUSIVE", detail: "Insulting wording" }).ok);
    assert.equal(validateReport({ reason: "NOT_A_REASON" }).ok, false);
    assert.equal(validateReviewAppeal({ reason: "short" }).ok, false);
    assert.ok(validateReviewAppeal({ reason: "The review contains no private information." }).ok);
});