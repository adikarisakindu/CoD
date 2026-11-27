import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
    actorRoleFor,
    appendComplaintEvent,
    authorizeComplaint
} from "@/lib/complaintData";
import {
    COMPLAINT_LIMITS,
    EVIDENCE_CONTENT_TYPES,
    type EvidenceContentType
} from "@/lib/complaints";
import { ADMIN_REF, STORE_MERCHANT_REF, pushNotifications, type NotificationDraft } from "@/lib/notify";

export const dynamic = "force-dynamic";

const MAX_BYTES = COMPLAINT_LIMITS.evidenceBytes;

function safeFileName(value: string): string {
    const base = value.replace(/[\\/:*?"<>|]+/g, "-").trim();
    return (base.length > 0 ? base : "evidence").slice(0, 120);
}

/**
 * POST /api/complaints/[id]/evidence
 * Multipart upload. Browser previews only need a content type the reviewer can
 * render safely, so the whitelist is enforced here and by a database check.
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["buyer", "merchant", "admin"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;

    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return NextResponse.json(
            { ok: false, error: "Upload evidence as multipart form data." },
            { status: 400 }
        );
    }

    const file = form.get("file");
    if (!(file instanceof File)) {
        return NextResponse.json({ ok: false, error: "Choose a file to attach." }, { status: 400 });
    }
    if (!EVIDENCE_CONTENT_TYPES.includes(file.type as EvidenceContentType)) {
        return NextResponse.json(
            { ok: false, error: "Evidence must be a PNG, JPEG, WebP image or a PDF." },
            { status: 400 }
        );
    }
    if (file.size <= 0 || file.size > MAX_BYTES) {
        return NextResponse.json(
            { ok: false, error: "Evidence files must be between 1 byte and 5 MB." },
            { status: 413 }
        );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const digest = crypto.createHash("sha256").update(buffer).digest("hex");
    const actorRole = actorRoleFor(auth.user);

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
                { ok: false, error: "This complaint no longer accepts evidence." },
                { status: 409 }
            );
        }

        const existing = await client.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM complaint_evidence WHERE case_id = $1 AND uploaded_by_ref = $2",
            [row.case_id, auth.user.userId]
        );
        if (Number(existing.rows[0].count) >= COMPLAINT_LIMITS.evidencePerParty) {
            await client.query("ROLLBACK");
            inTransaction = false;
            return NextResponse.json(
                {
                    ok: false,
                    error: `Each side can attach at most ${COMPLAINT_LIMITS.evidencePerParty} evidence files.`
                },
                { status: 409 }
            );
        }

        const insertRes = await client.query<{ id: string; created_at: string }>(
            `
      INSERT INTO complaint_evidence (
        case_id, uploaded_by_role, uploaded_by_ref,
        file_name, content_type, byte_size, sha256, file_data
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id, created_at
      `,
            [
                row.case_id,
                actorRole,
                auth.user.userId,
                safeFileName(file.name),
                file.type,
                buffer.length,
                digest,
                buffer
            ]
        );

        await client.query(
            `
      UPDATE cases
      SET
        evidence_count = (SELECT count(*) FROM complaint_evidence WHERE case_id = $1),
        last_activity_at = NOW(),
        updated_at = NOW(),
        version = version + 1
      WHERE id = $1
      `,
            [row.case_id]
        );

        await appendComplaintEvent(client, {
            caseId: row.case_id,
            eventType: "evidence.added",
            actorRole,
            actorRef: auth.user.userId,
            summary: `${actorRole === "admin" ? "Platform review" : actorRole === "buyer" ? "Buyer" : "Seller"} attached evidence: ${safeFileName(file.name)}.`,
            details: { contentType: file.type, byteSize: buffer.length, sha256: digest }
        });

        const notifications: NotificationDraft[] = [];
        if (actorRole === "buyer") {
            notifications.push({
                recipientRef: STORE_MERCHANT_REF,
                recipientRole: "seller",
                title: "New evidence attached",
                body: `${row.display_reference} has new buyer evidence to review.`,
                targetView: "complaints",
                targetId: row.display_reference,
                isTest: row.is_test
            });
        } else if (actorRole === "seller" && row.buyer_ref) {
            notifications.push({
                recipientRef: row.buyer_ref,
                recipientRole: "buyer",
                title: "Seller attached evidence",
                body: `${row.display_reference} has new seller evidence to review.`,
                targetView: "complaints",
                targetId: row.display_reference,
                isTest: row.is_test
            });
        }
        if (actorRole !== "admin") {
            notifications.push({
                recipientRef: ADMIN_REF,
                recipientRole: "admin",
                title: "Evidence added to a complaint",
                body: `${row.display_reference} received a new evidence file.`,
                targetView: "complaints",
                targetId: row.display_reference,
                isTest: row.is_test
            });
        }
        await pushNotifications(client, notifications);

        await client.query("COMMIT");
        inTransaction = false;

        return NextResponse.json(
            {
                ok: true,
                evidence: {
                    id: insertRes.rows[0].id,
                    fileName: safeFileName(file.name),
                    contentType: file.type,
                    byteSize: buffer.length,
                    uploadedByRole: actorRole,
                    uploadedByName: actorRole === "buyer" ? row.buyer_name : actorRole === "seller" ? row.store_name : "Platform review",
                    createdAt: insertRes.rows[0].created_at,
                    url: `/api/complaints/${row.display_reference}/evidence/${insertRes.rows[0].id}`
                }
            },
            { status: 201, headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
        console.error("Failed to store complaint evidence:", error);
        return NextResponse.json(
            { ok: false, error: "The evidence file could not be stored." },
            { status: 500 }
        );
    } finally {
        client.release();
    }
}