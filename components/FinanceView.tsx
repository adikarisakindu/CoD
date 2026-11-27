"use client";

import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { Payout, PayoutStatus, PayoutSummary } from "@/lib/demo";
import {
  money,
  payoutStatusLabel,
  payoutTone,
  signedMoney
} from "@/lib/format";
import { Metric } from "./Metric";
import { PageHeading } from "./PageHeading";

const statusRank: Record<PayoutStatus, number> = {
  SHORT: 0,
  DUPLICATE: 1,
  UNMATCHED: 2,
  OVERPAID: 3,
  MATCHED: 4
};

export function FinanceView({
  payouts,
  summary
}: {
  payouts: Payout[];
  summary: PayoutSummary;
}) {
  const sorted = [...payouts].sort((a, b) => statusRank[a.status] - statusRank[b.status]);
  const statementRef = payouts[0]?.payoutRef ?? "No statement imported";
  const statementCount = new Set(payouts.map((item) => item.payoutRef)).size;
  // A single chip only names a batch when every row belongs to it.
  const statementLabel = statementCount > 1 ? `${statementCount} batches` : statementRef;
  const pendingNet = summary.netPaid - summary.matchedNet;

  return (
    <>
      <PageHeading
        eyebrow="COD control"
        title="Reconciliation workbench"
        description="Expected remittance and reported payouts stay separate until a documented allocation is posted. Every imported row keeps its source reference."
        meta={[
          { label: "Statement", value: statementLabel },
          { label: "Rows", value: String(payouts.length) }
        ]}
      />

      <div className="figures">
        <Metric
          label="Matched"
          value={money(summary.matchedNet)}
          note={`${summary.matchedCount} ${summary.matchedCount === 1 ? "line" : "lines"} at exact match`}
          tone="accent"
        />
        <Metric
          label="Needs review"
          value={money(pendingNet)}
          note={`${summary.exceptionCount} of ${summary.rowCount} rows need a disposition`}
        />
        <Metric
          label="Expected net"
          value={money(summary.expected)}
          note={`${statementCount} statement ${statementCount === 1 ? "batch" : "batches"}`}
        />
        <Metric
          label="Courier deductions"
          value={money(summary.deductions)}
          note="Total reported deductions"
        />
      </div>

      <div className="finance-layout">
        <section className="panel" aria-labelledby="statement-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="statement-title">
                Payout statement rows
              </h2>
              <p className="panel-sub">Stored statement rows · expected is derived per waybill</p>
            </div>
            <span className="statement-mark">{statementLabel}</span>
          </div>

          <div className="table-wrap">
            <table className="data ledger">
              <thead>
                <tr>
                  <th scope="col">Waybill / reference</th>
                  <th scope="col">Order</th>
                  <th scope="col" className="num">
                    Gross
                  </th>
                  <th scope="col" className="num">
                    Deduction
                  </th>
                  <th scope="col" className="num">
                    Net paid
                  </th>
                  <th scope="col" className="num">
                    Expected
                  </th>
                  <th scope="col" className="num">
                    Variance
                  </th>
                  <th scope="col">Disposition</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => {
                  return (
                    <tr key={row.id}>
                      <td>
                        <span className="cell-main">{row.waybill}</span>
                        <span className="cell-sub">{row.payoutRef}</span>
                      </td>
                      <td>
                        <span className="cell-main" style={{ fontVariantNumeric: "normal" }}>
                          {row.orderRef ?? "No linked order"}
                        </span>
                        <span className="cell-sub">{row.id}</span>
                      </td>
                      <td className="num nowrap" data-label="Gross">
                        {money(row.gross)}
                      </td>
                      <td className="num nowrap muted" data-label="Deduction">
                        {money(row.deduction)}
                      </td>
                      <td className="num nowrap strong" data-label="Net paid">
                        {money(row.net)}
                      </td>
                      <td className="num nowrap" data-label="Expected">
                        {row.expected === null ? (
                          <span className="muted">No expectation</span>
                        ) : (
                          money(row.expected)
                        )}
                      </td>
                      <td className="num nowrap" data-label="Variance">
                        {row.variance === null ? (
                          <span className="muted">—</span>
                        ) : (
                          <span
                            className={`variance ${row.variance < 0 ? "neg" : row.variance > 0 ? "pos" : ""}`}
                          >
                            {signedMoney(row.variance)}
                          </span>
                        )}
                      </td>
                      <td data-label="Disposition">
                        <span className={`pill ${payoutTone(row.status)}`}>
                          {payoutStatusLabel(row.status)}
                        </span>
                        {row.issue && <span className="cell-sub">{row.issue}</span>}
                      </td>
                    </tr>
                  );
                })}
                {sorted.length === 0 && (
                  <tr>
                    <td colSpan={8}>
                      <div className="empty">No payout rows have been imported yet.</div>
                    </td>
                  </tr>
                )}
              </tbody>
              {sorted.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={2}>Statement totals · {summary.rowCount} rows</td>
                    <td className="num" data-label="Gross">
                      {money(summary.grossPaid)}
                    </td>
                    <td className="num" data-label="Deduction">
                      {money(summary.deductions)}
                    </td>
                    <td className="num" data-label="Net paid">
                      {money(summary.netPaid)}
                    </td>
                    <td className="num" data-label="Expected">
                      {money(summary.expected)}
                    </td>
                    <td className="num" data-label="Variance">
                      {summary.variance === 0 ? (
                        <span className="variance">{money(0)}</span>
                      ) : (
                        <span className={summary.variance < 0 ? "variance neg" : "variance pos"}>
                          {signedMoney(summary.variance)}
                        </span>
                      )}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        <div className="finance-notes">
          <section className="panel" aria-labelledby="integrity-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="integrity-title">
                  Statement integrity
                </h2>
                <p className="panel-sub">Source-row checks and audit state</p>
              </div>
              <CheckCircle2 size={15} color="var(--ok)" aria-hidden="true" />
            </div>
            <div className="panel-body integrity">
              <div className="integrity-row">
                <span>Rows imported</span>
                <strong>{summary.rowCount} valid</strong>
              </div>
              <div className="integrity-row">
                <span>Automatic matches</span>
                <strong>
                  {summary.matchedCount} of {summary.rowCount}
                </strong>
              </div>
              <div className="integrity-row">
                <span>Pending exceptions</span>
                <strong>{summary.exceptionCount}</strong>
              </div>
              <div className="integrity-row">
                <span>Shortfall to recover</span>
                <strong>{money(summary.shortfall)}</strong>
              </div>
              <div className="integrity-row">
                <span>Overpayment to confirm</span>
                <strong>{money(summary.overpayment)}</strong>
              </div>
              <div className="integrity-row">
                <span>Unapplied cash</span>
                <strong>{money(summary.unmatchedNet)}</strong>
              </div>
              <div className="integrity-row">
                <span>Duplicate cash</span>
                <strong>{money(summary.duplicateNet)}</strong>
              </div>
              <div className="integrity-row">
                <span>Duplicate guard</span>
                <span className={`pill ${summary.duplicateCount > 0 ? "warn" : "ok"}`}>
                  {summary.duplicateCount} flagged
                </span>
              </div>
              <div className="notice" style={{ marginTop: 14 }}>
                <AlertCircle />
                <span>
                  Rows with unknown references or amount differences never post silently.
                </span>
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="policy-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="policy-title">
                  Reconciliation policy
                </h2>
                <p className="panel-sub">Applied to every import</p>
              </div>
            </div>
            <div className="panel-body">
              <ol className="policy-list">
                <li>
                  <span>01</span>
                  <p>Expected and actual remittance are never combined before an allocation.</p>
                </li>
                <li>
                  <span>02</span>
                  <p>Shortfall, duplicate and unmatched rows require a manual disposition.</p>
                </li>
                <li>
                  <span>03</span>
                  <p>A waybill can only settle one payout row; repeats are flagged, not merged.</p>
                </li>
              </ol>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}