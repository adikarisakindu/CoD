import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
    actorNameFor,
    actorRoleFor,
    appendComplaintEvent,
    authorizeComplaint
} from "@/lib/complaintData";
import { pushNotifications } from "@/lib/notify";

export const dynamic = "force-dynamic";

/**
 * POST /api/complaints/[id]/withdraw
 * The filing party can withdraw while the complaint is still open. The row is
 * kept with a WITHDRAWN state so the timestamped history is never erased.
 */
export async function POST(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["buyer", "merchant"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;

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
        if (!access.canWithdraw) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "Only the filing party can withdraw an open complaint." },
                { status: 409 }
            );
        }

        const actorRole = actorRoleFor(auth.user);

        await client.query(
            `
      UPDATE cases
      SET state = 'WITHDRAWN', last_activity_at = NOW(), updated_at = NOW(), version = version + 1
      WHERE id = $1
      `,
            [row.case_id]
        );

        await appendComplaintEvent(client, {
            caseId: row.case_id,
            eventType: "complaint.withdrawn",
            actorRole,
            actorRef: auth.user.userId,
            summary: `${actorNameFor(auth.user, row)} withdrew ${row.display_reference}.`
        });

        if (row.buyer_ref && actorRole === "seller") {
            await pushNotifications(client, [
                {
                    recipientRef: row.buyer_ref,
                    recipientRole: "buyer",
                    title: "Complaint withdrawn",
                    body: `${row.display_reference} was withdrawn by the store.`,
                    targetView: "complaints",
                    targetId: row.display_reference,
                    isTest: row.is_test
                }
            ]);
        }

        await client.query("COMMIT");
        inTransaction = false;

        return NextResponse.json(
            { ok: true, state: "WITHDRAWN" },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        console.error("Failed to withdraw complaint:", error);
        return NextResponse.json({ ok: false, error: "The complaint could not be withdrawn." }, { status: 500 });
    } finally {
        client.release();
    }
}