import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
    COMPLAINT_SELECT,
    appendComplaintEvent,
    publicComplaint,
    type ComplaintRow
} from "@/lib/complaintData";
import {
    isDisputableOrderState,
    validateComplaintDraft
} from "@/lib/complaints";
import {
    ADMIN_REF,
    DEMO_STORE_SLUG,
    STORE_MERCHANT_REF,
    pushNotifications,
    type NotificationDraft
} from "@/lib/notify";
import { isTestRequest } from "@/lib/testMode";

export const dynamic = "force-dynamic";

/**
 * GET /api/complaints
 * Buyer: complaints against their own orders. Merchant: the store. Admin: all.
 * Automated rows stay hidden from an operator session but remain visible to a
 * test session so a browser run can verify the flow it just created.
 */
export async function GET(request: NextRequest) {
    const auth = await requireSession(["buyer", "merchant", "admin"]);
    if (!auth.ok) return auth.response;

    const includeTest = isTestRequest(request);
    const params: unknown[] = [includeTest];
    let where = "WHERE (NOT c.is_test OR $1)";

    if (auth.user.role === "buyer") {
        params.push(auth.user.userId);
        where += ` AND u.external_ref = $${params.length}`;
    } else if (auth.user.role === "merchant") {
        params.push(DEMO_STORE_SLUG);
        where += ` AND s.slug = $${params.length}`;
    }

    try {
        const res = await db.query<ComplaintRow>(
            `${COMPLAINT_SELECT} ${where} ORDER BY c.last_activity_at DESC, c.created_at DESC LIMIT 200`,
            params
        );

        return NextResponse.json(
            { ok: true, complaints: res.rows.map(publicComplaint) },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to load complaints:", error);
        return NextResponse.json(
            { ok: false, error: "Database error while loading complaints." },
            { status: 500, headers: { "Cache-Control": "no-store" } }
        );
    }
}

type OrderForComplaint = {
    id: string;
    display_reference: string;
    state: string;
    store_id: string;
    store_slug: string;
    buyer_ref: string | null;
    buyer_name: string;
};

/**
 * POST /api/complaints
 * A buyer files against their own order; a merchant files against an order in
 * their store. The filing party is taken from the session, never the body.
 */
export async function POST(request: NextRequest) {
    const auth = await requireSession(["buyer", "merchant"]);
    if (!auth.ok) return auth.response;

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const validation = validateComplaintDraft(raw);
    if (!validation.ok) {
        return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
    }
    const input = validation.data;
    const isTest = isTestRequest(request);
    const reporterRole = auth.user.role === "buyer" ? "buyer" : "seller";

    const client = await db.connect();
    let inTransaction = false;
    try {
        await client.query("BEGIN");
        inTransaction = true;

        const orderRes = await client.query<OrderForComplaint>(
            `
      SELECT
        o.id,
        o.display_reference,
        o.state,
        o.store_id,
        s.slug AS store_slug,
        u.external_ref AS buyer_ref,
        u.display_name AS buyer_name
      FROM orders o
      JOIN users u ON u.id = o.buyer_id
      JOIN stores s ON s.id = o.store_id
      WHERE o.display_reference = $1
      LIMIT 1
      `,
            [input.orderId]
        );

        if (orderRes.rows.length === 0) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: `Order '${input.orderId}' was not found.` },
                { status: 404 }
            );
        }

        const order = orderRes.rows[0];
        if (auth.user.role === "buyer" && order.buyer_ref !== auth.user.userId) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "You can only report an issue on your own orders." },
                { status: 403 }
            );
        }
        if (auth.user.role === "merchant" && order.store_slug !== DEMO_STORE_SLUG) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "This order does not belong to your store." },
                { status: 403 }
            );
        }
        if (!isDisputableOrderState(order.state)) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "This order cannot be disputed in its current state." },
                { status: 409 }
            );
        }

        const active = await client.query(
            `
      SELECT 1 FROM cases
      WHERE order_id = $1 AND reporter_role = $2
        AND state IN ('OPEN', 'IN_REVIEW', 'APPEALED')
      LIMIT 1
      `,
            [order.id, reporterRole]
        );
        if (active.rows.length > 0) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                {
                    ok: false,
                    error: "There is already an open complaint from this side on that order."
                },
                { status: 409 }
            );
        }

        const refRes = await client.query<{ display_reference: string }>(
            "SELECT 'CASE-' || nextval('case_ref_seq')::text AS display_reference"
        );
        const displayReference = refRes.rows[0].display_reference;

        const insertRes = await client.query<{ id: string }>(
            `
      INSERT INTO cases (
        display_reference, order_id, subject, state, category, remark,
        reporter_role, reporter_ref, complaint_category, desired_outcome, severity,
        evidence_count, is_test, last_activity_at
      )
      VALUES ($1, $2, $3, 'OPEN', 'UNKNOWN', $4, $5, $6, $7, $8, $9, 0, $10, NOW())
      RETURNING id
      `,
            [
                displayReference,
                order.id,
                input.subject,
                input.description,
                reporterRole,
                auth.user.userId,
                input.category,
                input.desiredOutcome,
                input.severity,
                isTest
            ]
        );
        const caseId = insertRes.rows[0].id;

        await appendComplaintEvent(client, {
            caseId,
            eventType: "complaint.created",
            actorRole: reporterRole,
            actorRef: auth.user.userId,
            summary:
                reporterRole === "buyer"
                    ? `Buyer filed a complaint on ${order.display_reference}.`
                    : `Seller filed a complaint on ${order.display_reference}.`,
            details: { category: input.category, desiredOutcome: input.desiredOutcome }
        });

        const recipient =
            reporterRole === "buyer"
                ? { ref: STORE_MERCHANT_REF, role: "seller" }
                : order.buyer_ref
                    ? { ref: order.buyer_ref, role: "buyer" }
                    : null;

        const notifications: NotificationDraft[] = [];
        if (recipient) {
            notifications.push({
                recipientRef: recipient.ref,
                recipientRole: recipient.role,
                title: "New complaint filed",
                body: `${displayReference} was opened on ${order.display_reference}. Review the details and respond.`,
                targetView: "complaints",
                targetId: displayReference,
                isTest
            });
        }
        if (input.severity === "HIGH") {
            notifications.push({
                recipientRef: ADMIN_REF,
                recipientRole: "admin",
                title: "High-severity complaint",
                body: `${displayReference} was filed as high severity on ${order.display_reference}.`,
                targetView: "complaints",
                targetId: displayReference,
                isTest
            });
        }
        await pushNotifications(client, notifications);

        const created = await client.query<ComplaintRow>(
            `${COMPLAINT_SELECT} WHERE c.display_reference = $1 LIMIT 1`,
            [displayReference]
        );

        await client.query("COMMIT");
        inTransaction = false;

        return NextResponse.json(
            { ok: true, complaint: publicComplaint(created.rows[0]) },
            { status: 201, headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        if ((error as { code?: string })?.code === "23505") {
            return NextResponse.json(
                { ok: false, error: "An open complaint already exists for this party and order." },
                { status: 409 }
            );
        }
        console.error("Failed to file complaint:", error);
        return NextResponse.json(
            { ok: false, error: "The complaint could not be filed. Please try again." },
            { status: 500 }
        );
    } finally {
        client.release();
    }
}