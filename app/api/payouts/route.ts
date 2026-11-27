import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { reconcilePayouts, summarizeStatement, type PayoutInput } from "@/lib/reconciliation";
import type { OrderState, Payout, PayoutStatus } from "@/lib/domain";

export const dynamic = "force-dynamic";

type PayoutRow = {
  display_reference: string;
  waybill: string;
  payout_ref: string;
  order_ref: string | null;
  order_total_minor: string | null;
  order_state: OrderState | null;
  gross_minor: string;
  deduction_minor: string;
  net_minor: string;
  created_at: string;
};

/**
 * GET /api/payouts
 * Reconciliation is recomputed on every read from the imported rows and the
 * linked order. Stored `expected_minor` and `status` columns are treated as
 * import claims so a stale value can never be presented as a clean match.
 */
export async function GET() {
  const auth = await requireSession(["merchant", "finance"]);
  if (!auth.ok) return auth.response;

  try {
    const res = await db.query<PayoutRow>(`
      SELECT
        p.display_reference,
        p.waybill,
        p.payout_ref,
        o.display_reference AS order_ref,
        o.total_minor AS order_total_minor,
        o.state AS order_state,
        p.gross_minor,
        p.deduction_minor,
        p.net_minor,
        p.created_at
      FROM payouts p
      LEFT JOIN orders o ON o.id = p.order_id
      ORDER BY p.created_at ASC, p.display_reference ASC;
    `);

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

    const reconciled = reconcilePayouts(inputs);
    const summary = summarizeStatement(reconciled);

    const major = (value: number) => value / 100;

    const payouts: Payout[] = reconciled.map((row) => ({
      id: row.id,
      waybill: row.waybill,
      payoutRef: row.payoutRef,
      orderRef: row.orderRef,
      gross: major(row.grossMinor),
      deduction: major(row.deductionMinor),
      net: major(row.netMinor),
      expected: row.expectedMinor === null ? null : major(row.expectedMinor),
      variance: row.varianceMinor === null ? null : major(row.varianceMinor),
      status: row.status as PayoutStatus,
      issue: row.issue,
      duplicateOf: row.duplicateOf
    }));

    return NextResponse.json(
      {
        ok: true,
        payouts,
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
          duplicateNet: major(summary.duplicateNetMinor)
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