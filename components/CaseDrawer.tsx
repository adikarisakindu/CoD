"use client";

import { useState } from "react";
import { AlertCircle, FileText, X } from "lucide-react";
import { statusClass, type Case, type CaseCategory } from "@/lib/demo";

export function CaseDrawer({
  item,
  onClose,
  onSaveDecision,
  onOrderAction,
  admin
}: {
  item: Case;
  onClose: () => void;
  onSaveDecision: (
    id: string,
    category: CaseCategory,
    reviewerNote: string,
    version?: number
  ) => Promise<boolean>;
  onOrderAction: (action: string, id: string) => Promise<boolean>;
  admin: boolean;
}) {
  const [category, setCategory] = useState<CaseCategory>(item.category);
  const [reviewerNote, setReviewerNote] = useState(item.reviewerNote ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSave = async () => {
    setError("");
    if (category !== "UNKNOWN" && !reviewerNote.trim()) {
      setError("Please provide a neutral explanation before assigning attribution.");
      return;
    }

    setSubmitting(true);
    const ok = await onSaveDecision(item.id, category, reviewerNote.trim(), item.version);
    setSubmitting(false);
    if (ok) {
      onClose();
    }
  };

  const handleReattempt = async () => {
    setSubmitting(true);
    const ok = await onOrderAction("reattempt", item.orderId);
    setSubmitting(false);
    if (ok) {
      onClose();
    }
  };

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="drawer">
        <button className="drawer-close" onClick={onClose} type="button" aria-label="Close drawer">
          <X size={15} />
        </button>
        <p className="eyebrow">Case review · {item.id}</p>
        <h2 style={{ marginTop: 0 }}>{item.subject}</h2>
        <p className="muted">
          {item.orderId} · {item.buyer}
        </p>

        <div className="card" style={{ boxShadow: "none", margin: "24px 0" }}>
          <div className="card-body">
            <div className="stat-line">
              <span>Current state</span>
              <span className={`badge ${statusClass(item.state)}`}>
                {item.state.replaceAll("_", " ")}
              </span>
            </div>
            <div className="stat-line">
              <span>Evidence files</span>
              <strong>{item.evidence}</strong>
            </div>
            <div className="stat-line">
              <span>Record version</span>
              <strong>v{item.version ?? 1}</strong>
            </div>
          </div>
        </div>

        <p className="eyebrow">Reported remark</p>
        <div
          className="notice"
          style={{ background: "#f7f8fb", borderColor: "#e5e9f2", color: "#53617a" }}
        >
          <FileText />
          {item.remark}
        </div>

        <p className="eyebrow" style={{ marginTop: 24 }}>
          AI triage suggestion
        </p>
        <div className="card" style={{ boxShadow: "none", background: "#f7f8ff" }}>
          <div className="card-body">
            <div className="stat-line">
              <span>Topic</span>
              <strong>{item.prediction?.replaceAll("_", " ") ?? "Manual review"}</strong>
            </div>
            <div className="stat-line">
              <span>Confidence</span>
              <strong>
                {item.confidence !== null && item.confidence !== undefined
                  ? `${Math.round(item.confidence * 100)}%`
                  : "Unavailable"}
              </strong>
            </div>
            <small className="muted">Suggestion only · never writes attribution automatically</small>
          </div>
        </div>

        <p className="eyebrow" style={{ marginTop: 24 }}>
          Human decision
        </p>

        {error && (
          <div
            className="notice"
            style={{
              background: "#fdf2f2",
              borderColor: "#f8b4b4",
              color: "#9b1c1c",
              marginBottom: 14
            }}
          >
            <AlertCircle />
            <span>{error}</span>
          </div>
        )}

        <div className="field">
          <label htmlFor="case-category">Attribution category</label>
          <select
            id="case-category"
            name="category"
            className="select"
            value={category}
            onChange={(e) => setCategory(e.target.value as CaseCategory)}
          >
            <option value="UNKNOWN">UNKNOWN — unresolved</option>
            <option value="BUYER_RELATED">BUYER_RELATED</option>
            <option value="SELLER_RELATED">SELLER_RELATED</option>
            <option value="COURIER_RELATED">COURIER_RELATED</option>
            <option value="SHARED">SHARED</option>
          </select>
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="case-note">Neutral explanation</label>
          <textarea
            id="case-note"
            name="reviewerNote"
            value={reviewerNote}
            onChange={(e) => setReviewerNote(e.target.value)}
            placeholder="Explain what evidence supports this decision..."
          />
        </div>

        <div className="actions" style={{ marginTop: 18 }}>
          <button
            className="btn btn-primary"
            disabled={submitting}
            onClick={() => void handleSave()}
            type="button"
          >
            {submitting ? "Saving..." : "Save decision"}
          </button>
          {!admin && item.state === "AWAITING_BUYER" && (
            <button
              className="btn btn-secondary"
              disabled={submitting}
              onClick={() => void handleReattempt()}
              type="button"
            >
              Approve reattempt
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
