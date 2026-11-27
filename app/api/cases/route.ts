import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { triageCase } from "@/lib/triage";
import {
  ALLOWED_CASE_CATEGORIES,
  FIELD_LIMITS,
  type CaseCategory,
  type CaseState
} from "@/lib/domain";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireSession(["merchant", "admin"]);
  if (!auth.ok) return auth.response;

  try {
    const res = await db.query<{
      display_reference: string;
      order_ref: string;
      buyer_name: string;
      subject: string;
      state: CaseState;
      category: CaseCategory;
      remark: string;
      evidence_count: number;
      reviewer_note: string | null;
      decided_at: string | null;
      version: number;
    }>(`
      SELECT
        c.display_reference,
        o.display_reference AS order_ref,
        u.display_name AS buyer_name,
        c.subject,
        c.state,
        c.category,
        c.remark,
        c.evidence_count,
        c.reviewer_note,
        c.decided_at,
        c.version
      FROM cases c
      JOIN orders o ON o.id = c.order_id
      JOIN users u ON u.id = o.buyer_id
      WHERE NOT o.is_test
      ORDER BY c.created_at DESC;
    `);

    const cases = res.rows.map((row) => {
      // Triage is derived from the case text on every read. Nothing stored in
      // ai_prediction/ai_confidence is trusted or returned.
      const triage = triageCase({
        subject: row.subject,
        remark: row.remark,
        evidenceCount: row.evidence_count
      });

      return {
        id: row.display_reference,
        orderId: row.order_ref,
        buyer: row.buyer_name,
        subject: row.subject,
        state: row.state,
        category: row.category,
        remark: row.remark,
        prediction: triage.topic,
        confidence: triage.confidence,
        triageLabel: triage.label,
        triageRationale: triage.rationale,
        triageSignals: triage.signals,
        triageEngine: triage.engine,
        evidence: row.evidence_count,
        reviewerNote: row.reviewer_note,
        decidedAt: row.decided_at,
        version: Number(row.version)
      };
    });

    return NextResponse.json(
      { ok: true, cases },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Failed to fetch cases from PostgreSQL:", error);
    return NextResponse.json(
      { ok: false, error: "Database error while retrieving cases." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PATCH(request: Request) {
  const auth = await requireSession(["merchant", "admin"]);
  if (!auth.ok) return auth.response;

  let body: { id?: unknown; category?: unknown; reviewerNote?: unknown; version?: unknown };
  try {
    body = (await request.json()) as {
      id?: unknown;
      category?: unknown;
      reviewerNote?: unknown;
      version?: unknown;
    };
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  const category = typeof body.category === "string" ? (body.category.trim() as CaseCategory) : null;
  const reviewerNote = typeof body.reviewerNote === "string" ? body.reviewerNote.trim() : "";
  const expectedVersion =
    typeof body.version === "number" && Number.isInteger(body.version) ? body.version : null;

  if (!id || !category || !ALLOWED_CASE_CATEGORIES.includes(category)) {
    return NextResponse.json(
      { ok: false, error: "Valid case id and attribution category are required." },
      { status: 400 }
    );
  }

  if (category !== "UNKNOWN" && reviewerNote.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "A neutral evidence explanation is required when assigning attribution."
      },
      { status: 400 }
    );
  }

  if (reviewerNote.length > FIELD_LIMITS.reviewerNote) {
    return NextResponse.json(
      {
        ok: false,
        error: `Reviewer note must be ${FIELD_LIMITS.reviewerNote} characters or fewer.`
      },
      { status: 400 }
    );
  }

  try {
    const existing = await db.query<{ version: number }>(
      "SELECT version FROM cases WHERE display_reference = $1 LIMIT 1",
      [id]
    );

    if (existing.rows.length === 0) {
      return NextResponse.json({ ok: false, error: `Case '${id}' not found.` }, { status: 404 });
    }

    const versionToCheck = expectedVersion ?? existing.rows[0].version;
    const nextState: CaseState = category === "UNKNOWN" ? "IN_REVIEW" : "RESOLVED";

    const updateRes = await db.query<{
      display_reference: string;
      state: CaseState;
      category: CaseCategory;
      reviewer_note: string | null;
      decided_at: string;
      version: number;
    }>(
      `
        UPDATE cases
        SET
          category = $1,
          reviewer_note = $2,
          state = $3,
          decided_at = NOW(),
          updated_at = NOW(),
          version = version + 1
        WHERE display_reference = $4 AND version = $5
        RETURNING display_reference, state, category, reviewer_note, decided_at, version
      `,
      [category, reviewerNote || null, nextState, id, versionToCheck]
    );

    if (updateRes.rowCount === 0) {
      return NextResponse.json(
        { ok: false, error: "Case was modified concurrently. Refresh and try again." },
        { status: 409 }
      );
    }

    return NextResponse.json({
      ok: true,
      case: {
        id: updateRes.rows[0].display_reference,
        state: updateRes.rows[0].state,
        category: updateRes.rows[0].category,
        reviewerNote: updateRes.rows[0].reviewer_note,
        decidedAt: updateRes.rows[0].decided_at,
        version: updateRes.rows[0].version
      }
    });
  } catch (error) {
    console.error("Failed to update case decision in PostgreSQL:", error);
    return NextResponse.json({ ok: false, error: "Database update failed." }, { status: 500 });
  }
}
