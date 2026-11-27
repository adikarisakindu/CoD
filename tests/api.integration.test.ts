import test from "node:test";
import assert from "node:assert/strict";

/**
 * Live API integration checks.
 *
 * These run against a seeded database and a started Next.js server:
 *   $env:INTEGRATION="1"; $env:API_BASE_URL="http://localhost:3000"; npm run test:integration
 *
 * Every order created here carries the test-mode cookie, so it is stored with
 * `is_test = true` and is excluded from operator views. Reseed afterwards to
 * return the demo dataset to its pristine state.
 */
const BASE = process.env.API_BASE_URL ?? "http://localhost:3000";
const ENABLED = process.env.INTEGRATION === "1";

type Jar = Map<string, string>;

function cookieHeader(jar: Jar): string {
    return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function call(jar: Jar, path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    const cookie = cookieHeader(jar);
    if (cookie) headers.set("cookie", cookie);

    const response = await fetch(`${BASE}${path}`, { ...init, headers, redirect: "manual" });

    for (const raw of response.headers.getSetCookie()) {
        const [pair] = raw.split(";");
        const separator = pair.indexOf("=");
        const name = pair.slice(0, separator).trim();
        const value = pair.slice(separator + 1).trim();
        if (value) jar.set(name, value);
        else jar.delete(name);
    }

    return response;
}

async function signIn(userId: string): Promise<Jar> {
    const jar: Jar = new Map();
    const response = await call(jar, "/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId })
    });
    assert.equal(response.status, 200, `Sign-in failed for ${userId}`);
    return jar;
}

/** Test rows stay out of operator views but remain visible to this session. */
async function enableTestMode(jar: Jar): Promise<void> {
    const response = await call(jar, "/api/test-mode", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true })
    });
    assert.equal(response.status, 200, "Test mode could not be enabled");
}

const orderPayload = (verificationCode = "123456") => ({
    token: "demo",
    quantity: 1,
    buyerName: "E2E Test Buyer",
    buyerPhone: "+94 77 999 8877",
    verificationCode,
    address: { line1: "1 Test Lane", city: "Colombo 05", district: "Colombo" }
});

test("live API integration suite", { skip: !ENABLED && "set INTEGRATION=1 with a running server" }, async (t) => {
    await t.test("unauthenticated and cross-role requests are rejected", async () => {
        const anonymous = await call(new Map(), "/api/orders");
        assert.equal(anonymous.status, 401);

        const merchant = await signIn("demo-owner");
        const merchantDbCheck = await call(merchant, "/api/db-check");
        assert.equal(merchantDbCheck.status, 403);

        const finance = await signIn("demo-finance");
        const financeCases = await call(finance, "/api/cases");
        assert.equal(financeCases.status, 403);

        const admin = await signIn("demo-admin");
        const adminDbCheck = await call(admin, "/api/db-check");
        assert.equal(adminDbCheck.status, 200);
        const adminBody = (await adminDbCheck.json()) as Record<string, unknown>;
        assert.equal(adminBody.ok, true);
        assert.equal("database_name" in adminBody, false);
        assert.equal("database_user" in adminBody, false);
    });

    await t.test("buyers are scoped to their own orders and cannot approve", async () => {
        const buyer = await signIn("demo-buyer");
        const response = await call(buyer, "/api/orders");
        assert.equal(response.status, 200);
        const body = (await response.json()) as {
            orders: Array<{ id: string; buyer: string }>;
        };
        assert.ok(body.orders.length > 0);
        assert.ok(body.orders.every((order) => order.buyer === "Nadeesha Perera"));

        const approve = await call(buyer, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "approve", id: "COD-1044", version: 1 })
        });
        assert.equal(approve.status, 403);

        // Reattempt is allowed for buyers, but only on their own parcel.
        const foreign = await call(buyer, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "reattempt", id: "COD-1047", version: 1 })
        });
        assert.equal(foreign.status, 403);
    });

    await t.test("test-mode orders are idempotent and hidden from operator views", async () => {
        const merchant = await signIn("demo-owner");

        const testMode = await call(merchant, "/api/test-mode", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled: true })
        });
        assert.equal(testMode.status, 200);
        assert.equal(merchant.get("cod_test"), "1");

        const key = `e2e-${Date.now()}-idempotent`;
        const first = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": key },
            body: JSON.stringify(orderPayload())
        });
        assert.equal(first.status, 201);
        const firstBody = (await first.json()) as {
            order: { id: string; isTest: boolean; total: number; quantity: number; unitPrice: number };
        };
        assert.equal(firstBody.order.isTest, true);
        assert.equal(firstBody.order.quantity, 1);
        assert.equal(firstBody.order.unitPrice, 12900);

        const replay = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": key },
            body: JSON.stringify(orderPayload())
        });
        assert.equal(replay.status, 200);
        assert.equal(replay.headers.get("idempotency-replayed"), "true");
        const replayBody = (await replay.json()) as { order: { id: string } };
        assert.equal(replayBody.order.id, firstBody.order.id);

        // A retry without a key is refused while the first order is still fresh.
        const keyless = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(orderPayload())
        });
        assert.equal(keyless.status, 409);
        const keylessBody = (await keyless.json()) as { existingOrder?: string };
        assert.equal(keylessBody.existingOrder, firstBody.order.id);

        // A wrong code never reaches the insert.
        const wrongCode = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": `${key}-badcode` },
            body: JSON.stringify(orderPayload("000000"))
        });
        assert.equal(wrongCode.status, 422);

        // The test order must not appear in the operator order list.
        const orders = await call(merchant, "/api/orders");
        const ordersBody = (await orders.json()) as { orders: Array<{ id: string }> };
        assert.equal(
            ordersBody.orders.some((order) => order.id === firstBody.order.id),
            false
        );
    });

    await t.test("invalid checkout input and stale versions are rejected", async () => {
        const merchant = await signIn("demo-owner");
        await call(merchant, "/api/test-mode", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled: true })
        });

        const suffix = String(Date.now()).slice(-6);
        const payload = {
            ...orderPayload(),
            buyerName: `Validation Buyer ${suffix}`,
            buyerPhone: `+94 71 ${suffix.slice(0, 3)} ${suffix.slice(3)}`
        };

        const zeroQuantity = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": `e2e-${suffix}-q0` },
            body: JSON.stringify({ ...payload, quantity: 0 })
        });
        assert.equal(zeroQuantity.status, 400);

        const tooMany = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": `e2e-${suffix}-q21` },
            body: JSON.stringify({ ...payload, quantity: 21 })
        });
        assert.equal(tooMany.status, 400);

        const noCity = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": `e2e-${suffix}-nocity` },
            body: JSON.stringify({ ...payload, address: { line1: "1 Test Lane", city: "", district: "Colombo" } })
        });
        assert.equal(noCity.status, 400);

        const brokenJson = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{not-json"
        });
        assert.equal(brokenJson.status, 400);

        const created = await call(merchant, "/api/orders", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": `e2e-${suffix}-valid` },
            body: JSON.stringify(payload)
        });
        assert.equal(created.status, 201);
        const createdBody = (await created.json()) as { order: { id: string; version: number } };

        const approve = await call(merchant, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                action: "approve",
                id: createdBody.order.id,
                version: createdBody.order.version
            })
        });
        assert.equal(approve.status, 200);

        // Replaying the same version must lose the optimistic-lock race.
        const stale = await call(merchant, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                action: "approve",
                id: createdBody.order.id,
                version: createdBody.order.version
            })
        });
        assert.equal(stale.status, 409);

        const unknownAction = await call(merchant, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "teleport", id: createdBody.order.id })
        });
        assert.equal(unknownAction.status, 403);

        const unknownOrder = await call(merchant, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "approve", id: "COD-0000" })
        });
        assert.equal(unknownOrder.status, 404);
    });

    await t.test("an expired checkout link is rejected with 410", async () => {
        const merchant = await signIn("demo-owner");
        const response = await call(merchant, "/api/orders", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "idempotency-key": `e2e-${Date.now()}-expired`
            },
            body: JSON.stringify({ ...orderPayload(), token: "expired-demo" })
        });
        assert.equal(response.status, 410);
    });

    await t.test("payout reconciliation is derived, not read from import claims", async () => {
        const finance = await signIn("demo-finance");
        const response = await call(finance, "/api/payouts");
        assert.equal(response.status, 200);
        const body = (await response.json()) as {
            payouts: Array<{
                id: string;
                status: string;
                expected: number | null;
                variance: number | null;
                issue: string | null;
                duplicateOf: string | null;
            }>;
            summary: {
                rowCount: number;
                matchedCount: number;
                shortCount: number;
                unmatchedCount: number;
                duplicateCount: number;
                exceptionCount: number;
                grossPaid: number;
                deductions: number;
                netPaid: number;
                shortfall: number;
            };
        };

        const byId = new Map(body.payouts.map((row) => [row.id, row]));
        assert.equal(byId.get("ROW-91")?.status, "MATCHED");
        assert.equal(byId.get("ROW-92")?.status, "SHORT");
        assert.equal(byId.get("ROW-92")?.expected, 8150);
        assert.equal(byId.get("ROW-92")?.variance, -250);
        assert.match(byId.get("ROW-92")?.issue ?? "", /collected less/i);
        assert.equal(byId.get("ROW-93")?.status, "UNMATCHED");
        assert.equal(byId.get("ROW-93")?.expected, null);
        assert.equal(byId.get("ROW-94")?.status, "MATCHED");
        assert.equal(byId.get("ROW-95")?.status, "DUPLICATE");
        assert.equal(byId.get("ROW-95")?.duplicateOf, "ROW-94");

        const summary = body.summary;
        assert.equal(summary.rowCount, body.payouts.length);
        assert.equal(summary.exceptionCount, summary.rowCount - summary.matchedCount);
        assert.equal(summary.netPaid, summary.grossPaid - summary.deductions);
        assert.equal(summary.shortfall, 250);
        assert.equal(summary.matchedCount, 2);
        assert.equal(summary.duplicateCount, 1);
        assert.equal(summary.unmatchedCount, 1);
        assert.equal(summary.shortCount, 1);
    });

    await t.test("case triage is computed from the reported text", async () => {
        const merchant = await signIn("demo-owner");
        const response = await call(merchant, "/api/cases");
        assert.equal(response.status, 200);
        const body = (await response.json()) as {
            cases: Array<{
                id: string;
                prediction: string;
                confidence: number;
                triageLabel: string;
                triageEngine: string;
                triageRationale: string;
            }>;
        };

        const byId = new Map(body.cases.map((item) => [item.id, item]));
        assert.equal(byId.get("CASE-207")?.prediction, "ADDRESS_ISSUE");
        assert.equal(byId.get("CASE-208")?.prediction, "RECIPIENT_UNAVAILABLE");
        assert.equal(byId.get("CASE-206")?.prediction, "PARCEL_CONDITION");
        for (const item of byId.values()) {
            assert.equal(item.triageEngine, "rules-v1");
            assert.ok(item.confidence >= 0.35 && item.confidence <= 0.94);
            assert.ok(item.triageRationale.length > 0);
        }

        const longNote = await call(merchant, "/api/cases", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                id: "CASE-207",
                category: "BUYER_RELATED",
                reviewerNote: "x".repeat(1001),
                version: 1
            })
        });
        assert.equal(longNote.status, 400);
    });

    await t.test("complaint threads are two-way, authorized and auditable", async () => {
        const merchant = await signIn("demo-owner");
        await enableTestMode(merchant);

        const draft = {
            orderId: "COD-1042",
            category: "PAYMENT_ISSUE",
            description:
                "The buyer handed over less cash than the invoice at the door and the balance was never settled.",
            desiredOutcome: "APOLOGY",
            severity: "MEDIUM"
        };

        const filed = await call(merchant, "/api/complaints", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(draft)
        });
        assert.equal(filed.status, 201);
        const filedBody = (await filed.json()) as {
            complaint: {
                id: string;
                orderId: string;
                state: string;
                reporterRole: string;
                version: number;
            };
        };
        const reference = filedBody.complaint.id;
        assert.match(reference, /^CASE-\d+$/);
        assert.equal(filedBody.complaint.orderId, "COD-1042");
        assert.equal(filedBody.complaint.state, "OPEN");
        assert.equal(filedBody.complaint.reporterRole, "seller");

        // One open complaint per side per order.
        const duplicate = await call(merchant, "/api/complaints", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(draft)
        });
        assert.equal(duplicate.status, 409);

        const buyer = await signIn("demo-buyer");
        await enableTestMode(buyer);

        // A buyer cannot file against someone else's parcel.
        const foreign = await call(buyer, "/api/complaints", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...draft, orderId: "COD-1047" })
        });
        assert.equal(foreign.status, 403);

        const anonymousDetail = await call(new Map(), `/api/complaints/${reference}`);
        assert.equal(anonymousDetail.status, 401);

        const buyerDetailRes = await call(buyer, `/api/complaints/${reference}`);
        assert.equal(buyerDetailRes.status, 200);
        const buyerDetail = (await buyerDetailRes.json()) as {
            detail: {
                complaint: { state: string };
                messages: unknown[];
                evidence: unknown[];
                events: Array<{ eventType: string }>;
                assist: { engine: string; missingInformation: string[]; disclaimer: string };
                access: { canReply: boolean; canResolve: boolean; canAppeal: boolean };
            };
        };
        assert.equal(buyerDetail.detail.complaint.state, "OPEN");
        assert.equal(buyerDetail.detail.access.canReply, true);
        assert.equal(buyerDetail.detail.access.canResolve, false);
        assert.equal(buyerDetail.detail.access.canAppeal, false);
        assert.ok(buyerDetail.detail.events.some((event) => event.eventType === "complaint.created"));
        // Assistance is advisory: classification, gaps to fill, and a disclaimer.
        assert.equal(typeof buyerDetail.detail.assist.engine, "string");
        assert.ok(Array.isArray(buyerDetail.detail.assist.missingInformation));
        assert.ok(buyerDetail.detail.assist.disclaimer.length > 0);

        // The other party is notified and the notice can be marked read.
        const inboxRes = await call(buyer, "/api/notifications");
        assert.equal(inboxRes.status, 200);
        const inbox = (await inboxRes.json()) as {
            notifications: Array<{ id: string; targetView: string; targetId: string }>;
        };
        const notification = inbox.notifications.find(
            (item) => item.targetView === "complaints" && item.targetId === reference
        );
        assert.ok(notification, "The other party should be notified about the complaint");
        const readRes = await call(buyer, "/api/notifications", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: notification.id })
        });
        assert.equal(readRes.status, 200);
        const readBody = (await readRes.json()) as { ok: boolean; unreadCount: number };
        assert.equal(readBody.ok, true);
        assert.equal(typeof readBody.unreadCount, "number");

        // Counter-evidence is uploaded as multipart form data.
        const form = new FormData();
        form.append(
            "file",
            new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], {
                type: "image/png"
            }),
            "handover-count.png"
        );
        const uploaded = await call(buyer, `/api/complaints/${reference}/evidence`, {
            method: "POST",
            body: form
        });
        assert.equal(uploaded.status, 201);
        const uploadedBody = (await uploaded.json()) as {
            evidence: { id: string; contentType: string; url: string };
        };
        assert.equal(uploadedBody.evidence.contentType, "image/png");
        assert.equal(
            uploadedBody.evidence.url,
            `/api/complaints/${reference}/evidence/${uploadedBody.evidence.id}`
        );

        // Evidence bytes are scoped to the parties and the administrator.
        const anonymousEvidence = await call(new Map(), uploadedBody.evidence.url);
        assert.equal(anonymousEvidence.status, 401);
        const buyerEvidence = await call(buyer, uploadedBody.evidence.url);
        assert.equal(buyerEvidence.status, 200);
        assert.equal(buyerEvidence.headers.get("content-type"), "image/png");

        // A reply from the other side hands the thread to human review.
        const reply = await call(buyer, `/api/complaints/${reference}/messages`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                body: "The cash was counted twice at the door and the balance was handed over with the invoice."
            })
        });
        assert.equal(reply.status, 201);
        const replyBody = (await reply.json()) as {
            state: string;
            message: { authorRole: string };
        };
        assert.equal(replyBody.state, "IN_REVIEW");
        assert.equal(replyBody.message.authorRole, "buyer");

        // Only an administrator resolves a disputed complaint.
        const partyResolve = await call(merchant, `/api/complaints/${reference}/resolve`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                responsibility: "COURIER_RELATED",
                summary: "The seller tried to close the dispute without independent review."
            })
        });
        assert.equal(partyResolve.status, 403);

        const admin = await signIn("demo-admin");
        await enableTestMode(admin);

        const adminDetailRes = await call(admin, `/api/complaints/${reference}`);
        assert.equal(adminDetailRes.status, 200);
        const adminDetail = (await adminDetailRes.json()) as {
            detail: {
                complaint: { version: number };
                messages: Array<{ authorRole: string }>;
                evidence: Array<{ fileName: string }>;
                events: Array<{ eventType: string }>;
                assist: { suggestion: { category: string; confidence: number } };
                access: { canResolve: boolean };
            };
        };
        assert.equal(adminDetail.detail.access.canResolve, true);
        assert.equal(adminDetail.detail.evidence.length, 1);
        assert.equal(adminDetail.detail.evidence[0].fileName, "handover-count.png");
        assert.equal(adminDetail.detail.messages.length, 1);
        assert.ok(adminDetail.detail.events.length >= 3);
        assert.ok(adminDetail.detail.assist.suggestion.confidence > 0);
        const caseVersion = adminDetail.detail.complaint.version;

        const resolution = {
            responsibility: "COURIER_RELATED",
            summary: "The courier collected the parcel without counting the cash at handover.",
            version: caseVersion
        };
        const resolved = await call(admin, `/api/complaints/${reference}/resolve`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(resolution)
        });
        assert.equal(resolved.status, 200);
        const resolvedBody = (await resolved.json()) as { state: string; responsibility: string };
        assert.equal(resolvedBody.state, "RESOLVED");
        assert.equal(resolvedBody.responsibility, "COURIER_RELATED");

        // Replaying the decision against the stale version is refused.
        const stale = await call(admin, `/api/complaints/${reference}/resolve`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(resolution)
        });
        assert.equal(stale.status, 409);

        const appealDraft = {
            reason:
                "The cash was complete at handover and the courier counted it in front of both of us."
        };
        const appeal = await call(buyer, `/api/complaints/${reference}/appeal`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(appealDraft)
        });
        assert.equal(appeal.status, 201);
        const secondAppeal = await call(buyer, `/api/complaints/${reference}/appeal`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(appealDraft)
        });
        assert.equal(secondAppeal.status, 409);

        const decision = await call(admin, `/api/complaints/${reference}/appeal`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                decision: "OVERTURNED",
                note: "Doorstep photos and the invoice show the balance was never handed over.",
                responsibility: "SELLER_RELATED",
                summary: "The store invoice shows an uncollected balance, so the seller carries the loss."
            })
        });
        assert.equal(decision.status, 200);
        const decisionBody = (await decision.json()) as { state: string; responsibility: string };
        assert.equal(decisionBody.state, "RESOLVED");
        assert.equal(decisionBody.responsibility, "SELLER_RELATED");

        const finalRes = await call(merchant, `/api/complaints/${reference}`);
        assert.equal(finalRes.status, 200);
        const final = (await finalRes.json()) as {
            detail: {
                complaint: { state: string; responsibility: string; hasOpenAppeal: boolean };
                messages: unknown[];
                evidence: unknown[];
                events: Array<{ eventType: string }>;
                appeals: Array<{ state: string }>;
            };
        };
        assert.equal(final.detail.complaint.state, "RESOLVED");
        assert.equal(final.detail.complaint.responsibility, "SELLER_RELATED");
        assert.equal(final.detail.complaint.hasOpenAppeal, false);
        assert.equal(final.detail.appeals[0]?.state, "OVERTURNED");
        assert.equal(final.detail.messages.length, 1);
        assert.equal(final.detail.evidence.length, 1);
        // created, evidence, reply, resolved, appealed and the final decision.
        assert.ok(final.detail.events.length >= 6);
    });

    await t.test("verified reviews stay double-blind, private and moderated", async () => {
        type ReviewView = {
            id: string;
            orderId: string;
            direction: string;
            state: string;
            isAuthor: boolean;
            body: string;
        };
        type ReviewPayload = {
            eligible: Array<{ orderId: string }>;
            mine: ReviewView[];
            received: ReviewView[];
            publicStore: {
                summary: { status: string; average: number | null; count: number };
                reviews: ReviewView[];
            };
            moderation: {
                reports: Array<{ id: string; state: string }>;
                appeals: unknown[];
            } | null;
            buyerReliability: Array<{
                buyerRef: string;
                profile: {
                    status: string;
                    rating: { average: number | null; count: number };
                    explanation: string;
                };
            }> | null;
        };

        const merchant = await signIn("demo-owner");
        await enableTestMode(merchant);

        const beforeRes = await call(merchant, "/api/reviews");
        assert.equal(beforeRes.status, 200);
        const before = (await beforeRes.json()) as { data: ReviewPayload };
        // COD-1047 is delivered and the buyer already reviewed it, so the seller side is still owed.
        assert.ok(before.data.eligible.some((item) => item.orderId === "COD-1047"));
        assert.equal(
            before.data.mine.some((review) => review.orderId === "COD-1047"),
            false
        );
        assert.ok(Array.isArray(before.data.buyerReliability));
        assert.equal(before.data.moderation, null);
        // Only published buyer reviews of verified transactions count toward the storefront.
        assert.equal(before.data.publicStore.summary.status, "available");
        assert.equal(before.data.publicStore.summary.count, 3);
        assert.equal(before.data.publicStore.summary.average, 4.7);

        const sellerCategories = {
            communication: 4,
            addressClarity: 3,
            availability: 4,
            paymentReadiness: 5
        };

        // Private delivery details are rejected before a row is written.
        const leaky = await call(merchant, "/api/reviews", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                orderId: "COD-1047",
                rating: 4,
                categories: sellerCategories,
                body: "Buyer was reachable on +94 71 883 1204 and had the cash ready at the door."
            })
        });
        assert.equal(leaky.status, 400);
        const leakyBody = (await leaky.json()) as { error: string };
        assert.match(leakyBody.error, /private|phone/i);

        const draft = {
            orderId: "COD-1047",
            rating: 4,
            categories: sellerCategories,
            body: "Buyer answered every call, confirmed the flat number and had the exact cash ready at handover."
        };
        const submitted = await call(merchant, "/api/reviews", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(draft)
        });
        assert.equal(submitted.status, 201);
        const submittedBody = (await submitted.json()) as {
            review: { id: string; orderId: string; direction: string; state: string; isAuthor: boolean };
        };
        assert.equal(submittedBody.review.orderId, "COD-1047");
        assert.equal(submittedBody.review.direction, "SELLER_TO_BUYER");
        assert.equal(submittedBody.review.isAuthor, true);
        // The counterpart review already exists, so the double-blind window closes at once.
        assert.equal(submittedBody.review.state, "PUBLISHED");

        const duplicate = await call(merchant, "/api/reviews", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(draft)
        });
        assert.equal(duplicate.status, 409);

        const buyer = await signIn("demo-buyer");
        await enableTestMode(buyer);

        // Reviews are only possible on your own verified transactions.
        const foreign = await call(buyer, "/api/reviews", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                orderId: "COD-1047",
                rating: 5,
                categories: { itemAccuracy: 5, communication: 5, deliveryCare: 5, valueForMoney: 5 },
                body: "The parcel matched the listing, arrived sealed and the exact amount was collected."
            })
        });
        assert.equal(foreign.status, 403);

        const buyerViewRes = await call(buyer, "/api/reviews");
        assert.equal(buyerViewRes.status, 200);
        const buyerView = (await buyerViewRes.json()) as { data: ReviewPayload };
        // Buyer reliability is store-scoped and never handed to a buyer session.
        assert.equal(buyerView.data.buyerReliability, null);
        assert.equal(buyerView.data.moderation, null);
        assert.equal(buyerView.data.received.every((review) => review.state === "PUBLISHED"), true);
        assert.ok(buyerView.data.received.some((review) => review.orderId === "COD-1042"));
        assert.ok(buyerView.data.mine.some((review) => review.orderId === "COD-1042"));

        const afterRes = await call(merchant, "/api/reviews");
        assert.equal(afterRes.status, 200);
        const after = (await afterRes.json()) as { data: ReviewPayload };
        const mineRow = after.data.mine.find((review) => review.id === submittedBody.review.id);
        assert.ok(mineRow);
        assert.equal(mineRow.state, "PUBLISHED");
        const storefront = after.data.received.find(
            (review) => review.orderId === "COD-1042" && review.direction === "BUYER_TO_SELLER"
        );
        assert.ok(storefront, "The seeded buyer review should be visible to the store");
        // A sample that is too small is reported as insufficient, never as a score.
        assert.ok(after.data.buyerReliability && after.data.buyerReliability.length > 0);
        for (const entry of after.data.buyerReliability ?? []) {
            if (entry.profile.status === "insufficient") {
                assert.equal(entry.profile.rating.average, null);
                assert.ok(entry.profile.explanation.length > 0);
            }
        }

        const report = await call(merchant, `/api/reviews/${storefront.id}/report`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                reason: "FALSE_CLAIM",
                detail: "The order records show the delivery was completed on the first attempt."
            })
        });
        assert.equal(report.status, 201);
        const reportBody = (await report.json()) as { reportId: string };
        assert.ok(reportBody.reportId);

        // Authors cannot report their own review; reporting is for the other party.
        const selfReport = await call(buyer, `/api/reviews/${storefront.id}/report`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ reason: "SPAM" })
        });
        assert.equal(selfReport.status, 409);

        // Moderation belongs to a human administrator.
        const partyModerate = await call(merchant, `/api/reviews/${storefront.id}/moderate`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "HIDE", note: "We would like this hidden immediately." })
        });
        assert.equal(partyModerate.status, 403);

        const admin = await signIn("demo-admin");
        const queueRes = await call(admin, "/api/reviews");
        assert.equal(queueRes.status, 200);
        const queue = (await queueRes.json()) as { data: ReviewPayload };
        assert.ok(queue.data.moderation);
        const queued = queue.data.moderation?.reports.find((item) => item.id === reportBody.reportId);
        assert.ok(queued, "The report should reach the moderation queue");
        assert.equal(queued.state, "OPEN");

        const dismissal = await call(admin, `/api/reviews/${storefront.id}/moderate`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                action: "DISMISS_REPORT",
                note: "The report does not identify a rule breach, so the review stays published.",
                reportId: reportBody.reportId
            })
        });
        assert.equal(dismissal.status, 200);

        const decidedRes = await call(admin, "/api/reviews");
        assert.equal(decidedRes.status, 200);
        const decided = (await decidedRes.json()) as { data: ReviewPayload };
        assert.equal(
            decided.data.moderation?.reports.find((item) => item.id === reportBody.reportId)?.state,
            "DISMISSED"
        );
    });
});
