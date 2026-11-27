import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { authorizeComplaint } from "@/lib/complaintData";

export const dynamic = "force-dynamic";

/**
 * GET /api/complaints/[id]/evidence/[evidenceId]
 * Streams one evidence file to a party or administrator. The bytes never leave
 * the server for anyone else, and the response is marked no-store so a shared
 * browser cache cannot leak delivery evidence.
 */
export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string; evidenceId: string }> }
) {
    const auth = await requireSession(["buyer", "merchant", "admin"]);
    if (!auth.ok) return auth.response;

    const { id, evidenceId } = await params;

    if (!/^[0-9a-f-]{36}$/i.test(evidenceId)) {
        return NextResponse.json({ ok: false, error: "Evidence not found." }, { status: 404 });
    }

    try {
        const authorized = await authorizeComplaint(db, id, auth.user);
        if (!authorized.ok) {
            return NextResponse.json({ ok: false, error: authorized.error }, { status: authorized.status });
        }

        const res = await db.query<{
            file_name: string;
            content_type: string;
            byte_size: number;
            file_data: Buffer;
        }>(
            `
      SELECT file_name, content_type, byte_size, file_data
      FROM complaint_evidence
      WHERE id = $1 AND case_id = $2
      LIMIT 1
      `,
            [evidenceId, authorized.row.case_id]
        );

        if (res.rows.length === 0) {
            return NextResponse.json({ ok: false, error: "Evidence not found." }, { status: 404 });
        }

        const file = res.rows[0];
        const body = new Uint8Array(file.file_data);
        return new NextResponse(body, {
            status: 200,
            headers: {
                "Content-Type": file.content_type,
                "Content-Length": String(file.byte_size),
                "Content-Disposition": `inline; filename="${encodeURIComponent(file.file_name)}"`,
                "Content-Security-Policy": "sandbox",
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "private, no-store"
            }
        });
    } catch (error) {
        console.error("Failed to stream complaint evidence:", error);
        return NextResponse.json(
            { ok: false, error: "The evidence file could not be read." },
            { status: 500 }
        );
    }
}