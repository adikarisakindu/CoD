"use client";

import { useState } from "react";
import { AlertCircle, Sparkles } from "lucide-react";
import { statusClass, type Case, type CaseCategory } from "@/lib/demo";
import { CaseDrawer } from "./CaseDrawer";
import { PageHeading } from "./PageHeading";

export function CasesView({
  cases,
  onSaveDecision,
  onOrderAction,
  admin
}: {
  cases: Case[];
  onSaveDecision: (
    id: string,
    category: CaseCategory,
    reviewerNote: string,
    version?: number
  ) => Promise<boolean>;
  onOrderAction: (action: string, id: string) => Promise<boolean>;
  admin: boolean;
}) {
  const [selected, setSelected] = useState<Case | null>(null);
  const [filter, setFilter] = useState<"all" | "awaiting" | "appealed">("all");

  const filtered = cases.filter((item) => {
    if (filter === "awaiting") return item.state === "AWAITING_BUYER";
    if (filter === "appealed") return item.state === "APPEALED";
    return true;
  });

  return (
    <>
      <PageHeading
        eyebrow={admin ? "Human review queue" : "Delivery recovery"}
        title={admin ? "Assigned cases" : "Recovery cases"}
        description={
          admin
            ? "AI can suggest a topic. Only an assigned reviewer can decide attribution."
            : "Separate reported outcomes, evidence, recovery and responsibility."
        }
      >
        <button
          className="btn btn-primary"
          disabled={filtered.length === 0}
          onClick={() => setSelected(filtered[0] ?? null)}
          type="button"
        >
          <Sparkles />
          Run triage review
        </button>
      </PageHeading>

      <div className="notice" style={{ marginBottom: 20 }}>
        <AlertCircle />
        <span>
          <strong>Suggestion — not evidence.</strong> Predictions are scoped to redacted remark text and never change parcel state, trust history or COD ledger.
        </span>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3>{filtered.length} cases shown</h3>
            <p>Persisted in PostgreSQL · human decisions are versioned</p>
          </div>
          <div className="segmented">
            <button
              className={filter === "all" ? "active" : ""}
              onClick={() => setFilter("all")}
              type="button"
            >
              All
            </button>
            <button
              className={filter === "awaiting" ? "active" : ""}
              onClick={() => setFilter("awaiting")}
              type="button"
            >
              Awaiting buyer
            </button>
            <button
              className={filter === "appealed" ? "active" : ""}
              onClick={() => setFilter("appealed")}
              type="button"
            >
              Appealed
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Case</th>
                <th>Reported subject</th>
                <th>AI topic</th>
                <th>Evidence</th>
                <th>Human decision</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td>
                    <span className="order-number">{item.id}</span>
                    <div className="muted">
                      {item.orderId} · {item.buyer}
                    </div>
                  </td>
                  <td>
                    {item.subject}
                    <div className="muted">{item.remark}</div>
                  </td>
                  <td>
                    {item.prediction ? (
                      <>
                        <span className="badge blue">
                          {item.prediction.replaceAll("_", " ")}
                        </span>
                        <div className="muted">
                          Confidence{" "}
                          {item.confidence !== null && item.confidence !== undefined
                            ? `${Math.round(item.confidence * 100)}%`
                            : "—"}
                        </div>
                      </>
                    ) : (
                      <span className="muted">Manual triage</span>
                    )}
                  </td>
                  <td>
                    {item.evidence} file{item.evidence === 1 ? "" : "s"}
                  </td>
                  <td>
                    <span className={`badge ${statusClass(item.category)}`}>
                      {item.category.replaceAll("_", " ")}
                    </span>
                    <div className="muted">{item.state.replaceAll("_", " ")}</div>
                  </td>
                  <td>
                    <button
                      className="btn btn-secondary"
                      onClick={() => setSelected(item)}
                      type="button"
                    >
                      Review
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <CaseDrawer
          item={selected}
          onClose={() => setSelected(null)}
          onSaveDecision={onSaveDecision}
          onOrderAction={onOrderAction}
          admin={admin}
        />
      )}
    </>
  );
}
