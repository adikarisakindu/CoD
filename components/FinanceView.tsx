"use client";

import { AlertCircle, CheckCircle2, CircleDollarSign, Clock3 } from "lucide-react";
import { currency, statusClass, type Payout } from "@/lib/demo";
import { Metric } from "./Metric";
import { PageHeading } from "./PageHeading";

export function FinanceView({ payouts }: { payouts: Payout[] }) {
  const matchedRows = payouts.filter((item) => item.status === "MATCHED");
  const reviewRows = payouts.filter((item) => item.status !== "MATCHED");
  const matchedNet = matchedRows.reduce((sum, item) => sum + item.net, 0);
  const pendingNet = reviewRows.reduce((sum, item) => sum + item.net, 0);
  const expectedNet = payouts.reduce((sum, item) => sum + item.expected, 0);
  const totalDeductions = payouts.reduce((sum, item) => sum + item.deduction, 0);

  return (
    <>
      <PageHeading
        eyebrow="COD control"
        title="Reconciliation workbench"
        description="Expected and actual remittance remain separate until a documented allocation is posted."
      />

      <div className="metric-grid">
        <Metric
          icon={CheckCircle2}
          label="Matched"
          value={currency(matchedNet)}
          note={`${matchedRows.length} line${matchedRows.length === 1 ? "" : "s"} · exact match`}
          tone="green"
        />
        <Metric
          icon={Clock3}
          label="Needs review"
          value={currency(pendingNet)}
          note={`${reviewRows.length} short, duplicate or unmatched`}
          tone="amber"
        />
        <Metric
          icon={CircleDollarSign}
          label="Expected net"
          value={currency(expectedNet)}
          note={`Across ${payouts.length} imported payout rows`}
        />
        <Metric
          icon={AlertCircle}
          label="Courier deductions"
          value={currency(totalDeductions)}
          note="Total reported deductions"
          tone="amber"
        />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Payout statement rows</h3>
              <p>Persisted in PostgreSQL · linked by waybill</p>
            </div>
            <span className="badge blue">v1 mapping</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Waybill / reference</th>
                  <th>Reported gross</th>
                  <th>Net paid</th>
                  <th>Expected net</th>
                  <th>Disposition</th>
                </tr>
              </thead>
              <tbody>
                {payouts.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <span className="order-number">{row.waybill}</span>
                      <div className="muted">
                        {row.payoutRef}
                        {row.orderRef ? ` · ${row.orderRef}` : ""}
                      </div>
                    </td>
                    <td className="nowrap">
                      {currency(row.gross)}
                      <div className="muted">Deduction {currency(row.deduction)}</div>
                    </td>
                    <td className="nowrap">{currency(row.net)}</td>
                    <td className="nowrap">
                      {row.expected ? (
                        currency(row.expected)
                      ) : (
                        <span className="muted">No linked expectation</span>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${statusClass(row.status)}`}>{row.status}</span>
                      {row.status !== "MATCHED" && (
                        <div className="muted">Manual disposition required</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3>Import controls</h3>
              <p>Source-row integrity and audit state</p>
            </div>
            <CheckCircle2 color="#0e9f6e" />
          </div>
          <div className="card-body">
            <div className="stat-line">
              <span>Rows imported</span>
              <strong>{payouts.length} valid</strong>
            </div>
            <div className="stat-line">
              <span>Automatic matches</span>
              <strong>
                {matchedRows.length} of {payouts.length}
              </strong>
            </div>
            <div className="stat-line">
              <span>Pending exceptions</span>
              <strong>{reviewRows.length}</strong>
            </div>
            <div className="stat-line">
              <span>Duplicate guard</span>
              <span className="badge green">Flagged safely</span>
            </div>
            <div className="notice" style={{ marginTop: 18 }}>
              <AlertCircle />
              Rows with unknown references or amount differences never post silently.
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
