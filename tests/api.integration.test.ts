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

/**
 * Creates a product, a single-use checkout link and the resulting order, then
 * drives it through dispatch to DELIVERED. Each subtest owns the transaction it
 * asserts on, so a seeded order another suite already consumed can never make
 * the suite non-repeatable on a reused database.
 */
async function deliverFixtureOrder(merchant: Jar, prefix: string): Promise<string> {
    const suffix = `${prefix}-${String(Date.now()).slice(-7)}`;

    const productRes = await call(merchant, "/api/products", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
            name: `${prefix} fixture ${suffix}`,
            description: `Delivered transaction fixture for the ${prefix} checks.`,
            sku: `FIX-${suffix}`.toUpperCase(),
            unitPriceMinor: 64000,
            stockQuantity: 3,
            active: true
        })
    });
    assert.equal(productRes.status, 201, `${prefix} fixture product should be created`);
    const product = (await productRes.json()) as { product: { id: string } };

    const linkRes = await call(merchant, "/api/checkout-links", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
            productId: product.product.id,
            unitPriceMinor: 64000,
            deliveryFeeMinor: 6000,
            quantity: 1,
            singleUse: true,
            customerLabel: `${prefix} fixture`
        })
    });
    assert.equal(linkRes.status, 201, `${prefix} fixture link should be created`);
    const link = (await linkRes.json()) as { link: { token: string } };

    const orderRes = await call(merchant, "/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": `${suffix}-fixture` },
        body: JSON.stringify({
            token: link.link.token,
            quantity: 1,
            buyerName: "Nadeesha Perera",
            buyerPhone: "+94 77 234 8891",
            verificationCode: "123456",
            address: { line1: "18 Fixture Lane", city: "Colombo 05", district: "Colombo" }
        })
    });
    assert.equal(orderRes.status, 201, `${prefix} fixture order should be confirmed`);
    const created = (await orderRes.json()) as { order: { id: string; version: number } };
    const orderRef = created.order.id;

    let version = created.order.version;
    const transition = async (action: string, details?: Record<string, unknown>) => {
        const step = await call(merchant, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action, id: orderRef, version, details })
        });
        assert.equal(step.status, 200, `${prefix} fixture ${action} should succeed`);
        version = ((await step.json()) as { version: number }).version;
    };

    for (const action of ["approve", "start_packing", "mark_ready"]) await transition(action);
    await transition("dispatch", {
        courier: "Pronto Lanka",
        waybill: `FIX-WB-${suffix}`,
        courierChargeMinor: 4000,
        dispatchedAt: new Date().toISOString()
    });
    for (const action of ["mark_in_transit", "mark_out_for_delivery", "mark_delivered"]) {
        await transition(action);
    }

    return orderRef;
}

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

        // A plain operator session still never sees test rows.
        const operator = await signIn("demo-owner");
        const operatorOrders = await call(operator, "/api/orders");
        const operatorBody = (await operatorOrders.json()) as { orders: Array<{ id: string }> };
        assert.equal(
            operatorBody.orders.some((order) => order.id === firstBody.order.id),
            false
        );

        // The test session that wrote the row can see it, which is what allows
        // the permanent browser suite to verify its own persisted changes.
        const testOrders = await call(merchant, "/api/orders");
        const testBody = (await testOrders.json()) as { orders: Array<{ id: string }> };
        assert.equal(
            testBody.orders.some((order) => order.id === firstBody.order.id),
            true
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
            orderId: await deliverFixtureOrder(merchant, "complaint"),
            category: "PAYMENT_ISSUE",
            description:
                "The buyer handed over less cash than the invoice at the door and the balance was never settled.",
            desiredOutcome: "APOLOGY",
            severity: "MEDIUM"
        };
        const complaintOrder = draft.orderId;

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
        assert.equal(filedBody.complaint.orderId, complaintOrder);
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

        // A dedicated delivered transaction keeps this check repeatable: the
        // seeded orders are shared with the browser suite and cannot be assumed
        // un-reviewed.
        const reviewOrder = await deliverFixtureOrder(merchant, "review");

        const beforeRes = await call(merchant, "/api/reviews");
        assert.equal(beforeRes.status, 200);
        const before = (await beforeRes.json()) as { data: ReviewPayload };
        // The freshly delivered transaction is owed a seller review.
        assert.ok(before.data.eligible.some((item) => item.orderId === reviewOrder));
        assert.equal(before.data.mine.some((review) => review.orderId === reviewOrder), false);
        assert.ok(Array.isArray(before.data.buyerReliability));
        assert.equal(before.data.moderation, null);
        // Only published buyer reviews of verified transactions count toward the storefront.
        assert.equal(before.data.publicStore.summary.status, "available");
        const storefrontBefore = before.data.publicStore.summary;
        assert.ok(storefrontBefore.count >= 3);
        assert.ok(
            storefrontBefore.average !== null && storefrontBefore.average > 0 && storefrontBefore.average <= 5
        );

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
                orderId: reviewOrder,
                rating: 4,
                categories: sellerCategories,
                body: "Buyer was reachable on +94 71 883 1204 and had the cash ready at the door."
            })
        });
        assert.equal(leaky.status, 400);
        const leakyBody = (await leaky.json()) as { error: string };
        assert.match(leakyBody.error, /private|phone/i);

        const draft = {
            orderId: reviewOrder,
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
        assert.equal(submittedBody.review.orderId, reviewOrder);
        assert.equal(submittedBody.review.direction, "SELLER_TO_BUYER");
        assert.equal(submittedBody.review.isAuthor, true);
        // The buyer has not submitted yet, so the seller review stays in the
        // double-blind window instead of publishing straight away.
        assert.equal(submittedBody.review.state, "PENDING");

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

        // The buyer is eligible on the same transaction. Submitting their side
        // closes the double-blind window for both reviews at once.
        assert.ok(buyerView.data.eligible.some((item) => item.orderId === reviewOrder));
        const buyerFixtureReview = await call(buyer, "/api/reviews", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                orderId: reviewOrder,
                rating: 5,
                categories: { itemAccuracy: 5, communication: 5, deliveryCare: 5, valueForMoney: 4 },
                body: "The parcel arrived sealed, matched the listing and the cash handover was quick."
            })
        });
        assert.equal(buyerFixtureReview.status, 201);
        const buyerFixtureBody = (await buyerFixtureReview.json()) as { review: { state: string } };
        assert.equal(buyerFixtureBody.review.state, "PUBLISHED");

        const afterRes = await call(merchant, "/api/reviews");
        assert.equal(afterRes.status, 200);
        const after = (await afterRes.json()) as { data: ReviewPayload };
        const mineRow = after.data.mine.find((review) => review.id === submittedBody.review.id);
        assert.ok(mineRow);
        assert.equal(mineRow.state, "PUBLISHED");
        // Publishing exactly one new buyer review must move the storefront by one.
        assert.equal(after.data.publicStore.summary.count, storefrontBefore.count + 1);
        const storefront = after.data.received.find(
            (review) => review.orderId === "COD-1042" && review.direction === "BUYER_TO_SELLER"
        );
        assert.ok(storefront, "The seeded buyer review should be visible to the store");
        // The fixture's freshly published buyer review is the moderation subject,
        // so every run reports a review it owns instead of mutating a seeded one.
        const fixtureStorefront = after.data.received.find(
            (review) => review.orderId === reviewOrder && review.direction === "BUYER_TO_SELLER"
        );
        assert.ok(fixtureStorefront, "The fixture buyer review should be published to the store");
        // A sample that is too small is reported as insufficient, never as a score.
        assert.ok(after.data.buyerReliability && after.data.buyerReliability.length > 0);
        for (const entry of after.data.buyerReliability ?? []) {
            if (entry.profile.status === "insufficient") {
                assert.equal(entry.profile.rating.average, null);
                assert.ok(entry.profile.explanation.length > 0);
            }
        }

        const report = await call(merchant, `/api/reviews/${fixtureStorefront.id}/report`, {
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
        const selfReport = await call(buyer, `/api/reviews/${fixtureStorefront.id}/report`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ reason: "SPAM" })
        });
        assert.equal(selfReport.status, 409);

        // Moderation belongs to a human administrator.
        const partyModerate = await call(merchant, `/api/reviews/${fixtureStorefront.id}/moderate`, {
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

        const dismissal = await call(admin, `/api/reviews/${fixtureStorefront.id}/moderate`, {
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

    await t.test("catalogue to settlement: one order completes the whole commerce lifecycle", async () => {
        const merchant = await signIn("demo-owner");
        await enableTestMode(merchant);
        const suffix = String(Date.now()).slice(-7);

        // 1. The merchant creates a product with a real SKU, price and stock.
        const productRes = await call(merchant, "/api/products", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                name: `E2E Linen Shirt ${suffix}`,
                description: "Created by the permanent commerce integration test.",
                sku: `E2E-${suffix}`,
                unitPriceMinor: 55500,
                stockQuantity: 5,
                active: true
            })
        });
        assert.equal(productRes.status, 201);
        const product = (await productRes.json()) as {
            product: {
                id: string;
                stockQuantity: number;
                reservedQuantity: number;
                archived: boolean;
                active: boolean;
            };
        };
        assert.equal(product.product.stockQuantity, 5);
        assert.equal(product.product.archived, false);

        // Another store's product id cannot be edited through this session.
        const foreignEdit = await call(
            merchant,
            "/api/products/00000000-0000-4000-8000-000000000000",
            {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ action: "archive" })
            }
        );
        assert.equal(foreignEdit.status, 404);

        const invalidProduct = await call(merchant, "/api/products", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "", unitPriceMinor: 0, stockQuantity: -1 })
        });
        assert.equal(invalidProduct.status, 400);

        // 2. A single-use, personalised checkout link priced for one customer.
        const linkRes = await call(merchant, "/api/checkout-links", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                productId: product.product.id,
                unitPriceMinor: 55500,
                deliveryFeeMinor: 12000,
                quantity: 1,
                singleUse: true,
                customerLabel: "E2E customer",
                note: "Permanent commerce test"
            })
        });
        assert.equal(linkRes.status, 201);
        const link = (await linkRes.json()) as {
            link: { id: string; token: string; singleUse: boolean; maxUses: number | null; active: boolean };
        };
        assert.equal(link.link.singleUse, true);
        assert.equal(link.link.maxUses, 1);
        assert.equal(link.link.active, true);
        assert.match(link.link.token, /^[A-Za-z0-9_-]{20,32}$/);

        // 3-4. The buyer opens the link and confirms the order at the server price.
        const confirmation = (idempotencyKey: string) =>
            call(merchant, "/api/orders", {
                method: "POST",
                headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
                body: JSON.stringify({
                    token: link.link.token,
                    quantity: 1,
                    buyerName: "Nadeesha Perera",
                    buyerPhone: "+94 77 234 8891",
                    verificationCode: "123456",
                    address: {
                        line1: "18 Commerce Lane",
                        city: "Colombo 05",
                        district: "Colombo"
                    }
                })
            });

        const orderRes = await confirmation(`e2e-${suffix}-flow`);
        assert.equal(orderRes.status, 201);
        const created = (await orderRes.json()) as {
            order: {
                id: string;
                state: string;
                version: number;
                total: number;
                quantity: number;
                unitPrice: number;
                deliveryFee: number;
            };
        };
        assert.equal(created.order.state, "CONFIRMED");
        assert.equal(created.order.unitPrice, 555);
        assert.equal(created.order.deliveryFee, 120);
        assert.equal(created.order.total, 675);
        const orderRef = created.order.id;

        // The single-use link is exhausted and cannot create another order.
        assert.equal((await confirmation(`e2e-${suffix}-exhausted`)).status, 410);

        // 5. Stock moved from available into reserved exactly once.
        const afterSale = (await (await call(merchant, "/api/products")).json()) as {
            products: Array<{ id: string; stockQuantity: number; reservedQuantity: number }>;
        };
        const soldProduct = afterSale.products.find((item) => item.id === product.product.id);
        assert.ok(soldProduct);
        assert.equal(soldProduct.stockQuantity, 4);
        assert.equal(soldProduct.reservedQuantity, 1);

        const transition = async (action: string, version: number, details?: Record<string, unknown>) =>
            call(merchant, "/api/orders", {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ action, id: orderRef, version, details })
            });

        // 6-7. Approve, pack and mark ready for dispatch.
        let version = created.order.version;
        for (const action of ["approve", "start_packing", "mark_ready"]) {
            const step = await transition(action, version);
            assert.equal(step.status, 200, `${action} should succeed`);
            version = ((await step.json()) as { version: number }).version;
        }

        // 8. Dispatch requires courier evidence and records it as a manual update.
        assert.equal((await transition("dispatch", version)).status, 400);
        const waybill = `E2E-WB-${suffix}`;
        const dispatched = await transition("dispatch", version, {
            courier: "Pronto Lanka",
            waybill,
            courierChargeMinor: 4500,
            dispatchedAt: new Date().toISOString()
        });
        assert.equal(dispatched.status, 200);
        const dispatchedBody = (await dispatched.json()) as {
            state: string;
            version: number;
            inventoryState: string;
        };
        assert.equal(dispatchedBody.state, "DISPATCHED");
        assert.equal(dispatchedBody.inventoryState, "DISPATCHED");
        version = dispatchedBody.version;

        const afterDispatch = (await (await call(merchant, "/api/products")).json()) as {
            products: Array<{ id: string; stockQuantity: number; reservedQuantity: number }>;
        };
        const dispatchedProduct = afterDispatch.products.find(
            (item) => item.id === product.product.id
        );
        assert.ok(dispatchedProduct);
        assert.equal(dispatchedProduct.stockQuantity, 4);
        assert.equal(dispatchedProduct.reservedQuantity, 0);

        // 9-10. In transit, out for delivery and delivered.
        for (const action of ["mark_in_transit", "mark_out_for_delivery", "mark_delivered"]) {
            const step = await transition(action, version);
            assert.equal(step.status, 200, `${action} should succeed`);
            version = ((await step.json()) as { version: number }).version;
        }

        // 11-12. Courier settlement is imported and finance reconciles it.
        const finance = await signIn("demo-finance");
        await enableTestMode(finance);
        const csv = [
            "waybill,orderRef,gross,deduction,net,payoutRef",
            `${waybill},${orderRef},675.00,45.00,630.00,FIN-${suffix}`
        ].join("\n");
        const imported = await call(finance, "/api/payouts", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ batchRef: `E2E-${suffix}`, csv })
        });
        assert.equal(imported.status, 201);

        const statement = (await (await call(finance, "/api/payouts")).json()) as {
            payouts: Array<{
                id: string;
                waybill: string;
                status: string;
                expected: number | null;
                variance: number | null;
            }>;
        };
        const settlement = statement.payouts.find((row) => row.waybill === waybill);
        assert.ok(settlement, "The imported settlement should be listed");
        assert.equal(settlement.status, "MATCHED");
        assert.equal(settlement.expected, 630);
        assert.equal(settlement.variance, 0);

        // 13. Buyer and seller feedback on the same verified transaction.
        const buyer = await signIn("demo-buyer");
        await enableTestMode(buyer);

        const buyerReview = await call(buyer, "/api/reviews", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                orderId: orderRef,
                rating: 5,
                categories: {
                    itemAccuracy: 5,
                    communication: 5,
                    deliveryCare: 5,
                    valueForMoney: 4
                },
                body: "Parcel arrived sealed, the courier called ahead and the exact cash was collected."
            })
        });
        assert.equal(buyerReview.status, 201);

        const sellerReview = await call(merchant, "/api/reviews", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                orderId: orderRef,
                rating: 5,
                categories: {
                    communication: 5,
                    addressClarity: 5,
                    availability: 5,
                    paymentReadiness: 5
                },
                body: "Buyer confirmed the address promptly and had the exact cash ready at handover."
            })
        });
        assert.equal(sellerReview.status, 201);
        const sellerReviewBody = (await sellerReview.json()) as { review: { state: string } };
        assert.equal(sellerReviewBody.review.state, "PUBLISHED");

        // The same transaction cannot be reviewed twice.
        const duplicateReview = await call(buyer, "/api/reviews", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                orderId: orderRef,
                rating: 5,
                categories: {
                    itemAccuracy: 5,
                    communication: 5,
                    deliveryCare: 5,
                    valueForMoney: 4
                },
                body: "A second submission for the same order must never become a review."
            })
        });
        assert.equal(duplicateReview.status, 409);

        // 14-15. A complaint is filed, answered and resolved by an administrator.
        const complaintRes = await call(buyer, "/api/complaints", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                orderId: orderRef,
                category: "DAMAGED",
                description:
                    "The outer carton was crushed on one corner, although the shirt inside was unharmed.",
                desiredOutcome: "APOLOGY",
                severity: "LOW"
            })
        });
        assert.equal(complaintRes.status, 201);
        const complaint = (await complaintRes.json()) as { complaint: { id: string } };

        const reply = await call(merchant, `/api/complaints/${complaint.complaint.id}/messages`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                body: "The carton was sealed before handover; I will raise the handling issue with the courier."
            })
        });
        assert.equal(reply.status, 201);

        const admin = await signIn("demo-admin");
        await enableTestMode(admin);
        const detailRes = await call(admin, `/api/complaints/${complaint.complaint.id}`);
        assert.equal(detailRes.status, 200);
        const detail = (await detailRes.json()) as {
            detail: { complaint: { version: number } };
        };

        const resolved = await call(admin, `/api/complaints/${complaint.complaint.id}/resolve`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                responsibility: "COURIER_RELATED",
                summary: "The carton was damaged in transit after the store handed it over sealed.",
                version: detail.detail.complaint.version
            })
        });
        assert.equal(resolved.status, 200);
        const resolvedBody = (await resolved.json()) as {
            state: string;
            responsibility: string;
        };
        assert.equal(resolvedBody.state, "RESOLVED");
        assert.equal(resolvedBody.responsibility, "COURIER_RELATED");

        // Refresh persistence: the order, shipment and audit trail survive a reload.
        const refreshed = (await (await call(merchant, "/api/orders")).json()) as {
            orders: Array<{
                id: string;
                state: string;
                waybill: string | null;
                paymentState: string;
                reconciliationState: string;
                events: Array<{ eventType: string; metadata: Record<string, unknown> }>;
            }>;
        };
        const persisted = refreshed.orders.find((order) => order.id === orderRef);
        assert.ok(persisted);
        assert.equal(persisted.state, "DELIVERED");
        assert.equal(persisted.waybill, waybill);
        assert.equal(persisted.paymentState, "SETTLED");
        assert.equal(persisted.reconciliationState, "MATCHED");
        assert.ok(persisted.events.some((event) => event.eventType === "order.approve"));
        assert.ok(persisted.events.some((event) => event.eventType === "order.dispatch"));
        assert.ok(persisted.events.some((event) => event.eventType === "order.mark_delivered"));
        const dispatchEvent = persisted.events.find((event) => event.eventType === "order.dispatch");
        assert.equal(dispatchEvent?.metadata.manual, true);
    });

    await t.test("cancellation releases reserved stock and buyers cannot approve", async () => {
        const merchant = await signIn("demo-owner");
        await enableTestMode(merchant);
        const suffix = String(Date.now()).slice(-7);

        const productRes = await call(merchant, "/api/products", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                name: `E2E Cancel Product ${suffix}`,
                sku: `CAN-${suffix}`,
                unitPriceMinor: 20000,
                stockQuantity: 3,
                active: true
            })
        });
        assert.equal(productRes.status, 201);
        const product = (await productRes.json()) as { product: { id: string } };

        const linkRes = await call(merchant, "/api/checkout-links", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                productId: product.product.id,
                unitPriceMinor: 20000,
                deliveryFeeMinor: 0,
                quantity: 1,
                maxUses: 5
            })
        });
        assert.equal(linkRes.status, 201);
        const link = (await linkRes.json()) as { link: { token: string } };

        const orderRes = await call(merchant, "/api/orders", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "idempotency-key": `e2e-${suffix}-cancel`
            },
            body: JSON.stringify({
                token: link.link.token,
                quantity: 1,
                buyerName: "Nadeesha Perera",
                buyerPhone: "+94 77 234 8891",
                verificationCode: "123456",
                address: { line1: "18 Commerce Lane", city: "Colombo 05", district: "Colombo" }
            })
        });
        assert.equal(orderRes.status, 201);
        const order = (await orderRes.json()) as {
            order: { id: string; version: number; state: string };
        };

        const reserved = (await (await call(merchant, "/api/products")).json()) as {
            products: Array<{ id: string; stockQuantity: number; reservedQuantity: number }>;
        };
        const afterOrder = reserved.products.find((item) => item.id === product.product.id);
        assert.ok(afterOrder);
        assert.equal(afterOrder.stockQuantity, 2);
        assert.equal(afterOrder.reservedQuantity, 1);

        const buyer = await signIn("demo-buyer");
        await enableTestMode(buyer);

        // Approval is a store action even on the buyer's own order.
        const buyerApprove = await call(buyer, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "approve", id: order.order.id, version: order.order.version })
        });
        assert.equal(buyerApprove.status, 403);

        const cancel = await call(buyer, "/api/orders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                action: "cancel",
                id: order.order.id,
                version: order.order.version,
                details: { reason: "Ordered the wrong size by mistake." }
            })
        });
        assert.equal(cancel.status, 200);
        const cancelBody = (await cancel.json()) as { state: string };
        assert.equal(cancelBody.state, "CANCELLED");

        const released = (await (await call(merchant, "/api/products")).json()) as {
            products: Array<{ id: string; stockQuantity: number; reservedQuantity: number }>;
        };
        const afterCancel = released.products.find((item) => item.id === product.product.id);
        assert.ok(afterCancel);
        assert.equal(afterCancel.stockQuantity, 3);
        assert.equal(afterCancel.reservedQuantity, 0);
    });
});
