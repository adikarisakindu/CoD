import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { isTestRequest } from "@/lib/testMode";
import { reconcilePayouts, summarizeStatement, type PayoutInput } from "@/lib/reconciliation";
import {
  parseStatementCsv,
  statementToCsv,
  validateStatementRows,
  verifiedSettledMinor
} from "@/lib/finance";
import type { OrderState, Payout, PayoutStatus } from "@/lib/domain";

export const dynamic = "force-dynamic";

type PayoutRow = {
  id: string;
  display_reference: string;
  waybill: string;
  payout_ref: string;
  order_id: string | null;
  order_ref: string | null;
  order_total_minor: string | null;
  order_state: OrderState | null;
  gross_minor: string;
  deduction_minor: string;
  net_minor: string;
  courier: string | null;
  import_batch: string | null;
  resolution_state: "PENDING" | "RESOLVED";
  resolution_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  is_test: boolean;
  created_at: string;
};

async function loadStatement(
  storeScope: string | null,
  includeTest: boolean
): Promise<{
  rows: PayoutRow[];
  reconciled: ReturnType<typeof reconcilePayouts>;
}> {
  const params: (string | boolean)[] = [includeTest];
  let where = "WHERE (NOT p.is_test OR $1)";
  if (storeScope) {
    params.push(storeScope);
    where += " AND o.store_id = $2";
  }

  const res = await db.query<PayoutRow>(
    `
      SELECT
        p.id,
        p.display_reference,
        p.waybill,
        p.payout_ref,
        p.order_id,
        o.display_reference AS order_ref,
        o.total_minor AS order_total_minor,
        o.state AS order_state,
        p.gross_minor,
        p.deduction_minor,
        p.net_minor,
        p.courier,
        p.import_batch,
        p.resolution_state,
        p.resolution_note,
        p.resolved_by,
        p.resolved_at,
        p.is_test,
        p.created_at
      FROM payouts p
      LEFT JOIN orders o ON o.id = p.order_id
      ${where}
      ORDER BY p.created_at ASC, p.display_reference ASC;
    `,
    params
  );

  const inputs: PayoutInput[] = res.rows.map((row) => ({
    id: row.display_reference,
    waybill: row.waybill,
    payoutRef: row.payout_ref,
    orderRef: row.order_ref,
    orderTotalMinor: row.order_total_minor !== null ? Number(row.order_total_minor) : null,
    orderState: row.order_state,
    grossMinor: Number(row.gross_minor),
    deductionMinor: Number(row.deduction_minor),
    netMinor: Number(row.net_minor),
    createdAt: row.created_at
  }));

  return { rows: res.rows, reconciled: reconcilePayouts(inputs) };
}

function toPayout(row: PayoutRow, reconciled: ReturnType<typeof reconcilePayouts>[number]): Payout {
  const major = (value: number) => value / 100;
  return {
    id: row.display_reference,
    waybill: row.waybill,
    payoutRef: row.payout_ref,
    orderRef: row.order_ref,
    courier: row.courier,
    importBatch: row.import_batch,
    gross: major(reconciled.grossMinor),
    deduction: major(reconciled.deductionMinor),
    net: major(reconciled.netMinor),
    expected: reconciled.expectedMinor === null ? null : major(reconciled.expectedMinor),
    variance: reconciled.varianceMinor === null ? null : major(reconciled.varianceMinor),
    status: reconciled.status as PayoutStatus,
    resolutionState: row.resolution_state,
    resolutionNote: row.resolution_note,
    resolvedBy: row.resolved_by,
    resolvedAt: row.resolved_at,
    issue: reconciled.issue,
    duplicateOf: reconciled.duplicateOf
  };
}

/**
 * GET /api/payouts
 * Reconciliation is recomputed on every read from the imported rows and the
 * linked order. Stored `expected_minor` and `status` columns are treated as
 * import claims so a stale value can never be presented as a clean match.
 * `?format=csv` exports the same verified view for the finance file.
 */
export async function GET(request: NextRequest) {
  const auth = await requireSession(["merchant", "finance"]);
  if (!auth.ok) return auth.response;

  try {
    const storeScope = auth.user.role === "merchant"
      ? await (async () => {
        const res = await db.query<{ store_id: string }>(
          "SELECT store_id FROM store_members WHERE user_ref = $1 ORDER BY created_at ASC LIMIT 1",
          [auth.user.userId]
        );
        return res.rows[0]?.store_id ?? null;
      })()
      : null;

    const { rows, reconciled } = await loadStatement(storeScope, isTestRequest(request));
    const summary = summarizeStatement(reconciled);
    const major = (value: number) => value / 100;

    const resolvedIds = new Set(
      rows.filter((row) => row.resolution_state === "RESOLVED").map((row) => row.display_reference)
    );
    const verified = verifiedSettledMinor(reconciled, resolvedIds);

    if (request.nextUrl.searchParams.get("format") === "csv") {
      const byRef = new Map(rows.map((row) => [row.display_reference, row]));
      const csv = statementToCsv(
        reconciled.map((row) => {
          const stored = byRef.get(row.id);
          return {
            waybill: row.waybill,
            payoutRef: row.payoutRef,
            orderRef: row.orderRef,
            grossMinor: row.grossMinor,
            deductionMinor: row.deductionMinor,
            netMinor: row.netMinor,
            status: row.status,
            resolutionState: stored?.resolution_state ?? "PENDING"
          };
        })
      );
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="cod-settlement-${new Date()
            .toISOString()
            .slice(0, 10)}.csv"`,
          "Cache-Control": "no-store"
        }
      });
    }

    const storedByRef = new Map(rows.map((row) => [row.display_reference, row]));

    return NextResponse.json(
      {
        ok: true,
        payouts: reconciled.map((row) => toPayout(storedByRef.get(row.id)!, row)),
        summary: {
          rowCount: summary.rowCount,
          matchedCount: summary.matchedCount,
          shortCount: summary.shortCount,
          overpaidCount: summary.overpaidCount,
          unmatchedCount: summary.unmatchedCount,
          duplicateCount: summary.duplicateCount,
          exceptionCount: summary.exceptionCount,
          grossPaid: major(summary.grossPaidMinor),
          deductions: major(summary.deductionsMinor),
          netPaid: major(summary.netPaidMinor),
          expected: major(summary.expectedMinor),
          variance: major(summary.varianceMinor),
          matchedNet: major(summary.matchedNetMinor),
          shortfall: major(summary.shortfallMinor),
          overpayment: major(summary.overpaymentMinor),
          unmatchedNet: major(summary.unmatchedNetMinor),
          duplicateNet: major(summary.duplicateNetMinor),
          verifiedSettled: major(verified)
        }
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Failed to fetch payouts from PostgreSQL:", error);
    return NextResponse.json(
      { ok: false, error: "Database error while retrieving payouts." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * POST /api/payouts
 * Imports a courier statement as JSON rows or CSV text. Each row is matched to
 * an order by order reference first and waybill second. The stored status is
 * only an import claim; reconciliation is re-derived on every read.
 */
export async function POST(request: NextRequest) {
  const auth = await requireSession(["merchant", "finance"]);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const batchRef =
    typeof body.batchRef === "string" && body.batchRef.trim().length > 0
      ? body.batchRef.trim().slice(0, 64)
      : `STMT-${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const parsed =
    typeof body.csv === "string" && body.csv.trim().length > 0
      ? parseStatementCsv(body.csv, batchRef)
      : validateStatementRows(body.rows, batchRef);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const isTest = isTestRequest(request);
  const client = await db.connect();
  try {
    await client.query("BEGIN");

    const imported: Array<{ orderId: string | null }> = [];
    for (const row of parsed.rows) {
      let order: { id: string } | null = null;
      if (row.orderRef) {
        const byRef = await client.query<{ id: string }>(
          "SELECT id FROM orders WHERE display_reference = $1 LIMIT 1",
          [row.orderRef]
        );
        order = byRef.rows[0] ?? null;
      }
      if (!order) {
        const byWaybill = await client.query<{ id: string }>(
          "SELECT id FROM orders WHERE waybill = $1 LIMIT 1",
          [row.waybill]
        );
        order = byWaybill.rows[0] ?? null;
      }

      const displayReference = `PAY-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      const inserted = await client.query<{ id: string }>(
        `
          INSERT INTO payouts (
            display_reference, waybill, order_id, payout_ref, gross_minor,
            deduction_minor, net_minor, expected_minor, status, courier,
            import_batch, is_test, created_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'UNMATCHED', $9, $10, $11,
                  COALESCE($12::timestamptz, NOW()))
          RETURNING id
        `,
        [
          displayReference,
          row.waybill,
          order?.id ?? null,
          row.payoutRef,
          row.grossMinor,
          row.deductionMinor,
          row.netMinor,
          row.grossMinor,
          row.courier,
          batchRef,
          isTest,
          row.collectedAt
        ]
      );

      await client.query(
        `
          INSERT INTO payout_events (payout_id, event_type, actor_ref, note, metadata, is_test)
          VALUES ($1, 'payout.imported', $2, $3, $4::jsonb, $5)
        `,
        [
          inserted.rows[0].id,
          auth.user.userId,
          `Imported in batch ${batchRef}`,
          JSON.stringify({ orderRef: row.orderRef, collectedAt: row.collectedAt }),
          isTest
        ]
      );

      imported.push({ orderId: order?.id ?? null });
    }

    // Re-derive the whole statement, then post the result onto the linked
    // orders so fulfilment and finance never disagree about settlement.
    const all = await client.query<{
      display_reference: string;
      waybill: string;
      payout_ref: string;
      order_id: string | null;
      order_ref: string | null;
      order_total_minor: string | null;
      order_state: OrderState | null;
      gross_minor: string;
      deduction_minor: string;
      net_minor: string;
      created_at: string;
    }>(
      `
        SELECT p.display_reference, p.waybill, p.payout_ref, p.order_id,
               o.display_reference AS order_ref, o.total_minor AS order_total_minor,
               o.state AS order_state, p.gross_minor, p.deduction_minor,
               p.net_minor, p.created_at
        FROM payouts p
        LEFT JOIN orders o ON o.id = p.order_id
        WHERE p.is_test = $1
        ORDER BY p.created_at ASC, p.display_reference ASC
      `,
      [isTest]
    );

    const reconciled = reconcilePayouts(
      all.rows.map((row) => ({
        id: row.display_reference,
        waybill: row.waybill,
        payoutRef: row.payout_ref,
        orderRef: row.order_ref,
        orderTotalMinor: row.order_total_minor !== null ? Number(row.order_total_minor) : null,
        orderState: row.order_state,
        grossMinor: Number(row.gross_minor),
        deductionMinor: Number(row.deduction_minor),
        netMinor: Number(row.net_minor),
        createdAt: row.created_at
      }))
    );
    const orderIdByRef = new Map(
      all.rows.filter((row) => row.order_id).map((row) => [row.display_reference, row.order_id as string])
    );

    for (const row of reconciled) {
      const orderId = orderIdByRef.get(row.id);
      if (!orderId) continue;
      await client.query(
        `
          UPDATE orders
          SET reconciliation_state = $2,
              payment_state = CASE
                  WHEN $2 = 'MATCHED' AND payment_state <> 'SETTLED' AND state = 'DELIVERED'
                      THEN 'SETTLED'
                  ELSE payment_state
              END,
              updated_at = NOW()
          WHERE id = $1
        `,
        [orderId, row.status === "MATCHED" ? "MATCHED" : "EXCEPTION"]
      );
    }

    await client.query("COMMIT");

    return NextResponse.json(
      {
        ok: true,
        batchRef,
        imported: imported.length,
        verifiedSettled: Number(
          (reconciled.filter((row) => row.status === "MATCHED").reduce((sum, row) => sum + row.netMinor, 0) / 100).toFixed(2)
        )
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Statement import failed:", error);
    return NextResponse.json({ ok: false, error: "The statement could not be imported." }, { status: 500 });
  } finally {
    client.release();
  }
}

/**
 * PATCH /api/payouts
 * Resolves one exception with a mandatory written note. A resolved row counts
 * as verified settled cash and its order is marked `SETTLED`.
 */
export async function PATCH(request: NextRequest) {
  const auth = await requireSession(["merchant", "finance"]);
  if (!auth.ok) return auth.response;

  let body: { id?: unknown; note?: unknown; action?: unknown };
  try {
    body = (await request.json()) as { id?: unknown; note?: unknown; action?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing payout reference." }, { status: 400 });
  }
  if (note.length < 10 || note.length > 500) {
    return NextResponse.json(
      { ok: false, error: "A resolution note of 10 to 500 characters is required." },
      { status: 400 }
    );
  }

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const payoutRes = await client.query<{ id: string; order_id: string | null }>(
      "SELECT id, order_id FROM payouts WHERE display_reference = $1 FOR UPDATE",
      [id]
    );
    if (payoutRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Payout row not found." }, { status: 404 });
    }

    const payout = payoutRes.rows[0];
    await client.query(
      `
        UPDATE payouts
        SET resolution_state = 'RESOLVED',
            resolution_note = $2,
            resolved_by = $3,
            resolved_at = NOW()
        WHERE id = $1
      `,
      [payout.id, note, auth.user.userId]
    );
    await client.query(
      `
        INSERT INTO payout_events (payout_id, event_type, actor_ref, note, metadata, is_test)
        VALUES ($1, 'payout.resolved', $2, $3, $4::jsonb, $5)
      `,
      [
        payout.id,
        auth.user.userId,
        note,
        JSON.stringify({ action: body.action ?? "resolve" }),
        isTestRequest(request)
      ]
    );

    if (payout.order_id) {
      await client.query(
        `
          UPDATE orders
          SET payment_state = 'SETTLED', reconciliation_state = 'MATCHED', updated_at = NOW()
          WHERE id = $1 AND state = 'DELIVERED'
        `,
        [payout.order_id]
      );
    }

    await client.query("COMMIT");
    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Payout resolution failed:", error);
    return NextResponse.json(
      { ok: false, error: "The payout could not be resolved." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
