"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Download, FileUp, Upload, X } from "lucide-react";
import { type Payout, type PayoutStatus, type PayoutSummary } from "@/lib/demo";
import {
  formatDateTime,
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

const CSV_SAMPLE =
  "waybill,payoutRef,orderRef,gross,deduction,net,collectedAt\n" +
  "DX-804921,STMT-0412,COD-1042,12900.00,250.00,12650.00,2026-11-26";

export function FinanceView({
  payouts,
  summary,
  onToast,
  onChanged
}: {
  payouts: Payout[];
  summary: PayoutSummary;
  onToast: (message: string, kind?: "success" | "error") => void;
  onChanged: () => void | Promise<void>;
}) {
  const [importOpen, setImportOpen] = useState(false);
  const [batchRef, setBatchRef] = useState("");
  const [csv, setCsv] = useState("");
  const [importError, setImportError] = useState("");
  const [importBusy, setImportBusy] = useState(false);

  const [resolving, setResolving] = useState<Payout | null>(null);
  const [resolveNote, setResolveNote] = useState("");
  const [resolveError, setResolveError] = useState("");
  const [resolveBusy, setResolveBusy] = useState(false);

  const sorted = [...payouts].sort((a, b) => {
    const rank = (row: Payout) =>
      row.resolutionState === "RESOLVED" ? 5 : statusRank[row.status];
    return rank(a) - rank(b);
  });
  const statementCount = new Set(payouts.map((item) => item.payoutRef)).size;
  const statementRef = payouts[0]?.payoutRef ?? "No statement imported";
  const statementLabel = statementCount > 1 ? `${statementCount} batches` : statementRef;
  const unresolvedCount = payouts.filter(
    (row) => row.status !== "MATCHED" && row.resolutionState !== "RESOLVED"
  ).length;
  const pendingNet = Math.max(0, summary.netPaid - summary.verifiedSettled);

  const submitImport = async () => {
    setImportError("");
    if (!csv.trim()) {
      setImportError("Paste statement rows or load a CSV file first.");
      return;
    }
    setImportBusy(true);
    try {
      const res = await fetch("/api/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchRef: batchRef.trim() || undefined,
          csv
        })
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        batchRef?: string;
        imported?: number;
      };
      if (!res.ok || !data.ok) {
        setImportError(data.error || "The statement could not be imported.");
        return;
      }
      onToast(
        `Imported ${data.imported ?? 0} ${data.imported === 1 ? "row" : "rows"} in batch ${data.batchRef ?? "statement"
        }.`
      );
      setImportOpen(false);
      setCsv("");
      setBatchRef("");
      await onChanged();
    } catch {
      setImportError("Network error while importing the statement.");
    } finally {
      setImportBusy(false);
    }
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setCsv(await file.text());
      setImportError("");
    } catch {
      setImportError("That file could not be read.");
    }
  };

  const openResolve = (row: Payout) => {
    setResolving(row);
    setResolveNote("");
    setResolveError("");
  };

  const submitResolve = async () => {
    if (!resolving) return;
    setResolveError("");
    if (resolveNote.trim().length < 10) {
      setResolveError("Write at least 10 characters explaining the disposition.");
      return;
    }
    setResolveBusy(true);
    try {
      const res = await fetch("/api/payouts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: resolving.id, note: resolveNote.trim(), action: "resolve" })
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setResolveError(data.error || "The exception could not be resolved.");
        return;
      }
      onToast(`Exception ${resolving.id} resolved and counted as verified cash.`);
      setResolving(null);
      await onChanged();
    } catch {
      setResolveError("Network error while resolving the exception.");
    } finally {
      setResolveBusy(false);
    }
  };

  return (
    <>
      <PageHeading
        eyebrow="COD control"
        title="Reconciliation workbench"
        description="Import the courier's settlement statement, match each waybill to an order, and resolve every exception with a written note. Only matched or manually resolved cash is counted as verified."
        meta={[
          { label: "Statement", value: statementLabel },
          { label: "Rows", value: String(payouts.length) }
        ]}
      >
        <button
          className="btn btn-secondary"
          onClick={() => setImportOpen((open) => !open)}
          aria-expanded={importOpen}
          aria-controls="payout-import"
          type="button"
        >
          <Upload />
          Import statement
        </button>
        <a className="btn btn-primary" href="/api/payouts?format=csv" download>
          <Download />
          Export CSV
        </a>
      </PageHeading>

      {importOpen && (
        <section className="panel import-panel" id="payout-import" aria-labelledby="import-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="import-title">
                Import courier settlement
              </h2>
              <p className="panel-sub">
                Header: waybill, payoutRef, orderRef, gross, deduction, net, collectedAt. Amounts
                may include commas or a “Rs” prefix.
              </p>
            </div>
            <button
              className="icon-btn"
              aria-label="Close statement import"
              onClick={() => setImportOpen(false)}
              type="button"
            >
              <X />
            </button>
          </div>
          <div className="panel-body">
            <div className="form-grid">
              <div className="field">
                <label htmlFor="payout-batch">Batch reference (optional)</label>
                <input
                  id="payout-batch"
                  name="payoutBatch"
                  value={batchRef}
                  maxLength={64}
                  placeholder="e.g. DOMEX-W47"
                  onChange={(event) => setBatchRef(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="payout-file">Load CSV file</label>
                <input
                  id="payout-file"
                  name="payoutFile"
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={(event) => void loadFile(event.target.files?.[0])}
                />
              </div>
              <div className="field full">
                <label htmlFor="payout-csv">Statement rows (CSV)</label>
                <textarea
                  id="payout-csv"
                  name="payoutCsv"
                  data-testid="payout-csv"
                  value={csv}
                  placeholder={CSV_SAMPLE}
                  onChange={(event) => setCsv(event.target.value)}
                />
              </div>
              {importError && (
                <div className="notice danger full" role="alert">
                  <AlertCircle />
                  <span>{importError}</span>
                </div>
              )}
              <div className="form-actions">
                <button
                  className="btn btn-secondary"
                  onClick={() => setImportOpen(false)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="btn btn-primary"
                  data-testid="payout-import-submit"
                  disabled={importBusy}
                  onClick={() => void submitImport()}
                  type="button"
                >
                  <FileUp />
                  {importBusy ? "Importing…" : "Import & match"}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      <div className="figures">
        <Metric
          label="Verified settled"
          value={money(summary.verifiedSettled)}
          note={`Matched or manually resolved · ${summary.matchedCount} matched`}
          tone="accent"
        />
        <Metric
          label="Awaiting disposition"
          value={money(pendingNet)}
          note={`${unresolvedCount} of ${summary.rowCount} rows need a decision`}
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
              <p className="panel-sub">
                Expected is re-derived from the linked order on every read; stored status is only
                an import claim.
              </p>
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
                  <th scope="col">Resolution</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => (
                  <tr key={row.id} data-payout={row.id}>
                    <td>
                      <span className="cell-main">{row.waybill}</span>
                      <span className="cell-sub">
                        {row.payoutRef}
                        {row.importBatch ? ` · ${row.importBatch}` : ""}
                      </span>
                    </td>
                    <td>
                      <span className="cell-main" style={{ fontVariantNumeric: "normal" }}>
                        {row.orderRef ?? "No linked order"}
                      </span>
                      <span className="cell-sub">
                        {row.id}
                        {row.courier ? ` · ${row.courier}` : ""}
                      </span>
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
                          className={`variance ${row.variance < 0 ? "neg" : row.variance > 0 ? "pos" : ""
                            }`}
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
                      {row.duplicateOf && (
                        <span className="cell-sub">Repeats {row.duplicateOf}</span>
                      )}
                    </td>
                    <td data-label="Resolution">
                      {row.resolutionState === "RESOLVED" ? (
                        <>
                          <span className="pill ok">Resolved</span>
                          {row.resolvedAt && (
                            <span className="cell-sub">
                              {formatDateTime(row.resolvedAt)}
                              {row.resolvedBy ? ` · ${row.resolvedBy}` : ""}
                            </span>
                          )}
                          {row.resolutionNote && (
                            <span className="cell-sub">{row.resolutionNote}</span>
                          )}
                        </>
                      ) : row.status === "MATCHED" ? (
                        <span className="cell-sub subtle">Automatic match</span>
                      ) : (
                        <button
                          className="btn btn-secondary btn-sm"
                          data-testid="payout-resolve"
                          data-payout={row.id}
                          onClick={() => openResolve(row)}
                          type="button"
                        >
                          Resolve
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {sorted.length === 0 && (
                  <tr>
                    <td colSpan={9}>
                      <div className="empty">
                        No payout rows imported yet. Import a courier statement to reconcile COD
                        cash.
                      </div>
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
                <span>Exceptions open</span>
                <strong>{unresolvedCount}</strong>
              </div>
              <div className="integrity-row">
                <span>Verified settled</span>
                <strong>{money(summary.verifiedSettled)}</strong>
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
                  Rows with unknown references or amount differences never post silently and never
                  count as verified cash without a written disposition.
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
                  <p>Shortfall, duplicate and unmatched rows require a manual disposition note.</p>
                </li>
                <li>
                  <span>03</span>
                  <p>A waybill can only settle one payout row; repeats are flagged, not merged.</p>
                </li>
                <li>
                  <span>04</span>
                  <p>Only rows matched to a delivered order count as verified settled cash.</p>
                </li>
              </ol>
            </div>
          </section>
        </div>
      </div>

      {resolving && (
        <div
          className="dialog-scrim"
          role="presentation"
          onClick={() => !resolveBusy && setResolving(null)}
        >
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="resolve-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dialog-head">
              <div>
                <p className="eyebrow">Exception · {resolving.id}</p>
                <h2 id="resolve-title">Resolve settlement exception</h2>
              </div>
              <button
                className="icon-btn"
                aria-label="Close resolution dialog"
                onClick={() => setResolving(null)}
                disabled={resolveBusy}
                type="button"
              >
                <X />
              </button>
            </div>
            <div className="dialog-body">
              <div className="resolve-summary">
                <strong>
                  {resolving.waybill} · {payoutStatusLabel(resolving.status)}
                </strong>
                <span>
                  Order {resolving.orderRef ?? "unmatched"} · net paid {money(resolving.net)} ·
                  expected {resolving.expected === null ? "no expectation" : money(resolving.expected)}
                </span>
                {resolving.issue && <span>{resolving.issue}</span>}
                {resolving.duplicateOf && <span>Duplicate of {resolving.duplicateOf}</span>}
              </div>
              <div className="field">
                <label htmlFor="resolve-note">Disposition note (required)</label>
                <textarea
                  id="resolve-note"
                  name="resolveNote"
                  data-testid="payout-resolve-note"
                  rows={3}
                  maxLength={500}
                  value={resolveNote}
                  placeholder="What was checked, who confirmed it, and how the difference is treated."
                  onChange={(event) => setResolveNote(event.target.value)}
                />
              </div>
              {resolveError && (
                <div className="notice danger" style={{ marginTop: 14 }} role="alert">
                  <AlertCircle />
                  <span>{resolveError}</span>
                </div>
              )}
            </div>
            <div className="dialog-actions">
              <button
                className="btn btn-secondary"
                onClick={() => setResolving(null)}
                disabled={resolveBusy}
                type="button"
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                data-testid="payout-resolve-submit"
                onClick={() => void submitResolve()}
                disabled={resolveBusy}
                type="button"
              >
                {resolveBusy ? "Resolving…" : "Resolve exception"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
