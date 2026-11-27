import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
    actorNameFor,
    actorRoleFor,
    appendComplaintEvent,
    authorizeComplaint,
    publicComplaint,
    type ComplaintRow
} from "@/lib/complaintData";
import { stateAfterReply, validateMessageBody } from "@/lib/complaints";
import { ADMIN_REF, STORE_MERCHANT_REF, pushNotifications, type NotificationDraft } from "@/lib/notify";

export const dynamic = "force-dynamic";

/**
 * POST /api/complaints/[id]/messages
 * Both parties can respond. The first reply from the other side moves an open
 * complaint into human review; a message alone never resolves anything.
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["buyer", "merchant", "admin"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const validation = validateMessageBody((raw as { body?: unknown })?.body);
    if (!validation.ok) {
        return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
    }

    const client = await db.connect();
    let inTransaction = false;
    try {
        await client.query("BEGIN");
        inTransaction = true;

        const authorized = await authorizeComplaint(client, id, auth.user);
        if (!authorized.ok) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json({ ok: false, error: authorized.error }, { status: authorized.status });
        }
        const { row, access } = authorized;
        if (!access.canReply) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "This complaint no longer accepts replies." },
                { status: 409 }
            );
        }

        const actorRole = actorRoleFor(auth.user);
        const nextState = stateAfterReply(row.state, actorRole, row.reporter_role);

        const messageRes = await client.query<{ id: string; created_at: string }>(
            `
      INSERT INTO complaint_messages (case_id, author_role, author_ref, body)
      VALUES ($1, $2, $3, $4)
      RETURNING id, created_at
      `,
            [row.case_id, actorRole, auth.user.userId, validation.body]
        );

        await client.query(
            `
      UPDATE cases
      SET state = $1, last_activity_at = NOW(), updated_at = NOW(), version = version + 1
      WHERE id = $2
      `,
            [nextState, row.case_id]
        );

        await appendComplaintEvent(client, {
            caseId: row.case_id,
            eventType: "complaint.reply",
            actorRole,
            actorRef: auth.user.userId,
            summary: `${actorNameFor(auth.user, row)} replied to ${row.display_reference}.`,
            details: { stateAfter: nextState }
        });

        const notifications: NotificationDraft[] = [];
        const isTest = row.is_test;
        if (actorRole === "buyer") {
            notifications.push({
                recipientRef: STORE_MERCHANT_REF,
                recipientRole: "seller",
                title: "Buyer responded to a complaint",
                body: `${row.display_reference} has a new message from the buyer.`,
                targetView: "complaints",
                targetId: row.display_reference,
                isTest
            });
        } else if (actorRole === "seller" && row.buyer_ref) {
            notifications.push({
                recipientRef: row.buyer_ref,
                recipientRole: "buyer",
                title: "The seller responded",
                body: `${row.display_reference} has a new message from the seller.`,
                targetView: "complaints",
                targetId: row.display_reference,
                isTest
            });
        }
        if (actorRole !== "admin" && (nextState === "IN_REVIEW" || row.state === "IN_REVIEW")) {
            notifications.push({
                recipientRef: ADMIN_REF,
                recipientRole: "admin",
                title: "Complaint needs independent review",
                body: `${row.display_reference} has responses from both sides and is ready for a decision.`,
                targetView: "complaints",
                targetId: row.display_reference,
                isTest
            });
        }
        await pushNotifications(client, notifications);

        const refreshed = await client.query(
            `
      SELECT c.*, o.display_reference AS order_ref, o.state AS order_state,
        u.display_name AS buyer_name, u.external_ref AS buyer_ref, s.name AS store_name,
        s.slug AS store_slug,
        (SELECT count(*)::int FROM complaint_messages m WHERE m.case_id = c.id) AS message_count,
        (SELECT count(*)::int FROM complaint_evidence e WHERE e.case_id = c.id) AS evidence_count,
        EXISTS (SELECT 1 FROM complaint_appeals a WHERE a.case_id = c.id AND a.state = 'OPEN') AS has_open_appeal
      FROM cases c
      JOIN orders o ON o.id = c.order_id
      JOIN users u ON u.id = o.buyer_id
      JOIN stores s ON s.id = o.store_id
      WHERE c.id = $1
      `,
            [row.case_id]
        );

        await client.query("COMMIT");
        inTransaction = false;

        return NextResponse.json(
            {
                ok: true,
                state: nextState,
                message: {
                    id: messageRes.rows[0].id,
                    authorRole: actorRole,
                    authorName: actorNameFor(auth.user, row),
                    body: validation.body,
                    createdAt: messageRes.rows[0].created_at,
                    evidence: []
                },
                complaint: publicComplaint(refreshed.rows[0] as ComplaintRow)
            },
            { status: 201, headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        console.error("Failed to add complaint message:", error);
        return NextResponse.json(
            { ok: false, error: "The reply could not be saved." },
            { status: 500 }
        );
    } finally {
        client.release();
    }
}