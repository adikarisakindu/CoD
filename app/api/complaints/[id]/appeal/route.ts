import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
    actorNameFor,
    actorRoleFor,
    appendComplaintEvent,
    authorizeComplaint,
    findComplaintRow
} from "@/lib/complaintData";
import {
    responsibilityToAttribution,
    validateAppealReason,
    validateResolution,
    type Responsibility
} from "@/lib/complaints";
import { ADMIN_REF, pushNotifications } from "@/lib/notify";

export const dynamic = "force-dynamic";

/**
 * POST /api/complaints/[id]/appeal
 * A party appeals a resolved decision. One appeal can be open at a time and an
 * appeal moves the record back into the review queue; it never changes the
 * recorded responsibility by itself.
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["buyer", "merchant"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;

    let raw: unknown;
    try {
        raw = await request.json();
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
    }

    const validation = validateAppealReason((raw as { reason?: unknown })?.reason);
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
        if (!access.canAppeal) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                {
                    ok: false,
                    error:
                        "Only a party to a resolved complaint can appeal, and only once while an appeal is open."
                },
                { status: 409 }
            );
        }

        const appellantRole = actorRoleFor(auth.user);
        if (appellantRole === "admin") {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json({ ok: false, error: "Admins decide appeals, they do not file them." }, { status: 403 });
        }

        await client.query(
            `
      INSERT INTO complaint_appeals (case_id, appellant_role, appellant_ref, reason)
      VALUES ($1, $2, $3, $4)
      `,
            [row.case_id, appellantRole, auth.user.userId, validation.reason]
        );

        await client.query(
            `
      UPDATE cases
      SET state = 'APPEALED', last_activity_at = NOW(), updated_at = NOW(), version = version + 1
      WHERE id = $1
      `,
            [row.case_id]
        );

        await appendComplaintEvent(client, {
            caseId: row.case_id,
            eventType: "complaint.appealed",
            actorRole: appellantRole,
            actorRef: auth.user.userId,
            summary: `${actorNameFor(auth.user, row)} appealed the resolution of ${row.display_reference}.`,
            details: { reason: validation.reason }
        });

        await pushNotifications(client, [
            {
                recipientRef: ADMIN_REF,
                recipientRole: "admin",
                title: "Resolution appealed",
                body: `${row.display_reference} was appealed and needs a fresh independent decision.`,
                targetView: "complaints",
                targetId: row.display_reference,
                isTest: row.is_test
            }
        ]);

        await client.query("COMMIT");
        inTransaction = false;

        return NextResponse.json(
            { ok: true, state: "APPEALED" },
            { status: 201, headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        if ((error as { code?: string })?.code === "23505") {
            return NextResponse.json(
                { ok: false, error: "An appeal is already open for this complaint." },
                { status: 409 }
            );
        }
        console.error("Failed to appeal complaint:", error);
        return NextResponse.json({ ok: false, error: "The appeal could not be saved." }, { status: 500 });
    } finally {
        client.release();
    }
}

/**
 * PATCH /api/complaints/[id]/appeal
 * Administrator decision. Upholding keeps the recorded responsibility;
 * overturning requires a replacement responsibility and summary so the audit
 * trail always explains the final state.
 */
export async function PATCH(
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

    const body = (raw ?? {}) as {
        decision?: unknown;
        note?: unknown;
        responsibility?: unknown;
        summary?: unknown;
    };
    const decision = body.decision === "OVERTURNED" ? "OVERTURNED" : body.decision === "UPHELD" ? "UPHELD" : null;
    if (!decision) {
        return NextResponse.json(
            { ok: false, error: "Choose whether to uphold or overturn the appeal." },
            { status: 400 }
        );
    }
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length < 10 || note.length > 1000) {
        return NextResponse.json(
            { ok: false, error: "Record a decision note of 10 to 1000 characters." },
            { status: 400 }
        );
    }

    let replacement: { responsibility: Responsibility; summary: string } | null = null;
    if (decision === "OVERTURNED") {
        const resolution = validateResolution({ responsibility: body.responsibility, summary: body.summary });
        if (!resolution.ok) {
            return NextResponse.json({ ok: false, error: resolution.error }, { status: 400 });
        }
        replacement = { responsibility: resolution.responsibility, summary: resolution.summary };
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
        const { row } = authorized;
        if (row.state !== "APPEALED" || !row.has_open_appeal) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                { ok: false, error: "There is no open appeal to decide on this complaint." },
                { status: 409 }
            );
        }

        const appealRes = await client.query<{ id: string }>(
            "SELECT id FROM complaint_appeals WHERE case_id = $1 AND state = 'OPEN' LIMIT 1",
            [row.case_id]
        );

        await client.query(
            `
      UPDATE complaint_appeals
      SET state = $1, decided_by = $2, decision_note = $3, decided_at = NOW()
      WHERE id = $4
      `,
            [decision, auth.user.userId, note, appealRes.rows[0].id]
        );

        if (replacement) {
            await client.query(
                `
        UPDATE cases
        SET
          state = 'RESOLVED',
          responsibility = $1,
          category = $4,
          resolution_summary = $2,
          reviewer_note = $2,
          decided_at = NOW(),
          last_activity_at = NOW(),
          updated_at = NOW(),
          version = version + 1
        WHERE id = $3
        `,
                [
                    replacement.responsibility,
                    replacement.summary,
                    row.case_id,
                    responsibilityToAttribution(replacement.responsibility)
                ]
            );
        } else {
            await client.query(
                `
        UPDATE cases
        SET
          state = 'RESOLVED',
          decided_at = NOW(),
          last_activity_at = NOW(),
          updated_at = NOW(),
          version = version + 1
        WHERE id = $1
        `,
                [row.case_id]
            );
        }

        await appendComplaintEvent(client, {
            caseId: row.case_id,
            eventType: decision === "OVERTURNED" ? "appeal.overturned" : "appeal.upheld",
            actorRole: "admin",
            actorRef: auth.user.userId,
            summary:
                decision === "OVERTURNED"
                    ? `Administrator overturned the resolution of ${row.display_reference}.`
                    : `Administrator upheld the resolution of ${row.display_reference}.`,
            details: { note, responsibility: replacement?.responsibility ?? row.responsibility }
        });

        await pushNotifications(client, [
            {
                recipientRef: row.buyer_ref ?? ADMIN_REF,
                recipientRole: row.buyer_ref ? "buyer" : "admin",
                title: decision === "OVERTURNED" ? "Appeal overturned" : "Appeal upheld",
                body: `${row.display_reference} received a final decision after appeal.`,
                targetView: "complaints",
                targetId: row.display_reference,
                isTest: row.is_test
            }
        ]);

        await client.query("COMMIT");
        inTransaction = false;

        const updated = await findComplaintRow(db, id);

        return NextResponse.json(
            {
                ok: true,
                state: updated?.state ?? "RESOLVED",
                responsibility: updated?.responsibility ?? row.responsibility
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        console.error("Failed to decide complaint appeal:", error);
        return NextResponse.json(
            { ok: false, error: "The appeal decision could not be saved." },
            { status: 500 }
        );
    } finally {
        client.release();
    }
}