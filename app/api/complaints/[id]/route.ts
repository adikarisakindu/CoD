import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
    authorizeComplaint,
    buildAssist,
    loadComplaintDetail,
    publicComplaint
} from "@/lib/complaintData";
import type { ComplaintDetail } from "@/lib/domain";

export const dynamic = "force-dynamic";

/** GET /api/complaints/[id] — full thread, audit trail and advisory assistance. */
export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const auth = await requireSession(["buyer", "merchant", "admin"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;

    try {
        const authorized = await authorizeComplaint(db, id, auth.user);
        if (!authorized.ok) {
            return NextResponse.json(
                { ok: false, error: authorized.error },
                { status: authorized.status, headers: { "Cache-Control": "no-store" } }
            );
        }

        const thread = await loadComplaintDetail(db, authorized.row);
        const detail: ComplaintDetail = {
            complaint: publicComplaint(authorized.row),
            messages: thread.messages,
            evidence: thread.evidence,
            events: thread.events,
            appeals: thread.appeals,
            assist: buildAssist(authorized.row, thread),
            access: authorized.access
        };

        return NextResponse.json(
            { ok: true, detail },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Failed to load complaint detail:", error);
        return NextResponse.json(
            { ok: false, error: "Database error while loading the complaint." },
            { status: 500, headers: { "Cache-Control": "no-store" } }
        );
    }
}