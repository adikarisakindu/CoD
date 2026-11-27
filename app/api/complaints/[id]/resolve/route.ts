import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
    actorNameFor,
    appendComplaintEvent,
    authorizeComplaint
} from "@/lib/complaintData";
import { responsibilityToAttribution, validateResolution } from "@/lib/complaints";
import { ADMIN_REF, STORE_MERCHANT_REF, pushNotifications } from "@/lib/notify";

export const dynamic = "force-dynamic";

/**
 * POST /api/complaints/[id]/resolve
 * Only an administrator resolves an open complaint. The responsibility token
 * records the human decision and is the single input the trust summary reads.
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["admin"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const validation = validateResolution(raw);
    if (!validation.ok) {
        return NextResponse.json({ ok: false, error: validation.error }, { status: 400 });
    }

    const expectedVersion =
        typeof (raw as { version?: unknown }).version === "number"
            ? ((raw as { version: number }).version)
            : null;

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
        if (!access.canResolve) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "Only an open or in-review complaint can be resolved." },
                { status: 409 }
            );
        }

        const updateRes = await client.query(
            `
      UPDATE cases
      SET
        state = 'RESOLVED',
        responsibility = $1,
        category = $2,
        resolution_summary = $3,
        reviewer_note = $3,
        decided_at = NOW(),
        last_activity_at = NOW(),
        updated_at = NOW(),
        version = version + 1
      WHERE id = $4 AND version = $5
      `,
            [
                validation.responsibility,
                responsibilityToAttribution(validation.responsibility),
                validation.summary,
                row.case_id,
                expectedVersion ?? row.version
            ]
        );

        if (updateRes.rowCount === 0) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "The complaint changed while you were deciding. Reload and try again." },
                { status: 409 }
            );
        }

        await appendComplaintEvent(client, {
            caseId: row.case_id,
            eventType: "complaint.resolved",
            actorRole: "admin",
            actorRef: auth.user.userId,
            summary: `Administrator resolved ${row.display_reference} as ${validation.responsibility}.`,
            details: { responsibility: validation.responsibility, summary: validation.summary }
        });

        const notifications = [
            {
                recipientRef: STORE_MERCHANT_REF,
                recipientRole: "seller",
                title: "Complaint resolved",
                body: `${row.display_reference} was resolved after independent review.`,
                targetView: "complaints" as const,
                targetId: row.display_reference,
                isTest: row.is_test
            }
        ];
        if (row.buyer_ref) {
            notifications.push({
                recipientRef: row.buyer_ref,
                recipientRole: "buyer",
                title: "Complaint resolved",
                body: `${row.display_reference} was resolved after independent review.`,
                targetView: "complaints" as const,
                targetId: row.display_reference,
                isTest: row.is_test
            });
        }
        notifications.push({
            recipientRef: ADMIN_REF,
            recipientRole: "admin",
            title: "Decision recorded",
            body: `${row.display_reference} was resolved by ${actorNameFor(auth.user, row)}.`,
            targetView: "complaints" as const,
            targetId: row.display_reference,
            isTest: row.is_test
        });
        await pushNotifications(client, notifications);

        await client.query("COMMIT");
        inTransaction = false;

        return NextResponse.json(
            {
                ok: true,
                state: "RESOLVED",
                responsibility: validation.responsibility,
                resolutionSummary: validation.summary
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        console.error("Failed to resolve complaint:", error);
        return NextResponse.json(
            { ok: false, error: "The resolution could not be saved." },
            { status: 500 }
        );
    } finally {
        client.release();
    }
}