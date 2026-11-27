"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
    AlertCircle,
    CheckCircle2,
    FileText,
    Paperclip,
    Scale,
    Send,
    ShieldCheck,
    Sparkles,
    X
} from "lucide-react";
import type { ComplaintDetail, Role } from "@/lib/demo";
import {
    caseStateLabel,
    caseTone,
    complaintCategoryLabel,
    desiredOutcomeLabel,
    formatBytes,
    formatDateTime,
    orderStateLabel,
    responsibilityLabel,
    severityTone
} from "@/lib/format";
import { RESPONSIBILITIES, type Responsibility } from "@/lib/complaints";

type Toast = (message: string, kind?: "success" | "error") => void;

async function readJson(res: Response): Promise<{ ok?: boolean; error?: string }> {
    try {
        return (await res.json()) as { ok?: boolean; error?: string };
    } catch {
        return { ok: false, error: "The server returned an unreadable response." };
    }
}

export function ComplaintDetailPanel({
    reference,
    role,
    onClose,
    onChanged,
    onToast
}: {
    reference: string;
    role: Role;
    onClose: () => void;
    onChanged: () => void;
    onToast: Toast;
}) {
    const [detail, setDetail] = useState<ComplaintDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const [reply, setReply] = useState("");
    const [resolution, setResolution] = useState<{
        responsibility: Responsibility;
        summary: string;
    }>({ responsibility: "UNRESOLVED", summary: "" });
    const [appealReason, setAppealReason] = useState("");
    const [decision, setDecision] = useState<{
        decision: "UPHELD" | "OVERTURNED";
        note: string;
        responsibility: Responsibility;
        summary: string;
    }>({ decision: "UPHELD", note: "", responsibility: "SHARED", summary: "" });

    const fileRef = useRef<HTMLInputElement | null>(null);

    const reload = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch(`/api/complaints/${encodeURIComponent(reference)}`, {
                cache: "no-store"
            });
            const data = (await res.json()) as {
                ok?: boolean;
                detail?: ComplaintDetail;
                error?: string;
            };
            if (!res.ok || !data.ok || !data.detail) {
                throw new Error(data.error || "The complaint could not be loaded.");
            }
            setDetail(data.detail);
        } catch (err) {
            setError(err instanceof Error ? err.message : "The complaint could not be loaded.");
        } finally {
            setLoading(false);
        }
    }, [reference]);

    useEffect(() => {
        void reload();
    }, [reload]);

    const afterMutation = async (message: string) => {
        onToast(message);
        onChanged();
        await reload();
    };

    const sendReply = async () => {
        if (!detail || reply.trim().length === 0) return;
        setBusy("reply");
        try {
            const res = await fetch(`/api/complaints/${encodeURIComponent(reference)}/messages`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ body: reply })
            });
            const data = await readJson(res);
            if (!res.ok || !data.ok) throw new Error(data.error || "The reply was rejected.");
            setReply("");
            await afterMutation("Reply recorded in the complaint timeline.");
        } catch (err) {
            onToast(err instanceof Error ? err.message : "The reply failed.", "error");
        } finally {
            setBusy(null);
        }
    };

    const uploadEvidence = async (file: File) => {
        setBusy("evidence");
        try {
            const form = new FormData();
            form.set("file", file);
            const res = await fetch(`/api/complaints/${encodeURIComponent(reference)}/evidence`, {
                method: "POST",
                body: form
            });
            const data = await readJson(res);
            if (!res.ok || !data.ok) throw new Error(data.error || "The evidence was rejected.");
            await afterMutation("Evidence stored and added to the audit trail.");
        } catch (err) {
            onToast(err instanceof Error ? err.message : "The upload failed.", "error");
        } finally {
            if (fileRef.current) fileRef.current.value = "";
            setBusy(null);
        }
    };

    const resolveComplaint = async () => {
        if (!detail) return;
        setBusy("resolve");
        try {
            const res = await fetch(`/api/complaints/${encodeURIComponent(reference)}/resolve`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    responsibility: resolution.responsibility,
                    summary: resolution.summary,
                    version: detail.complaint.version
                })
            });
            const data = await readJson(res);
            if (!res.ok || !data.ok) throw new Error(data.error || "The resolution was rejected.");
            setResolution({ responsibility: "UNRESOLVED", summary: "" });
            await afterMutation("Resolution recorded with a timestamped audit entry.");
        } catch (err) {
            onToast(err instanceof Error ? err.message : "The resolution failed.", "error");
        } finally {
            setBusy(null);
        }
    };

    const fileAppeal = async () => {
        setBusy("appeal");
        try {
            const res = await fetch(`/api/complaints/${encodeURIComponent(reference)}/appeal`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reason: appealReason })
            });
            const data = await readJson(res);
            if (!res.ok || !data.ok) throw new Error(data.error || "The appeal was rejected.");
            setAppealReason("");
            await afterMutation("Appeal filed. An administrator will review it independently.");
        } catch (err) {
            onToast(err instanceof Error ? err.message : "The appeal failed.", "error");
        } finally {
            setBusy(null);
        }
    };

    const decideAppeal = async () => {
        setBusy("decision");
        try {
            const payload: Record<string, unknown> = {
                decision: decision.decision,
                note: decision.note
            };
            if (decision.decision === "OVERTURNED") {
                payload.responsibility = decision.responsibility;
                payload.summary = decision.summary;
            }
            const res = await fetch(`/api/complaints/${encodeURIComponent(reference)}/appeal`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            const data = await readJson(res);
            if (!res.ok || !data.ok) throw new Error(data.error || "The appeal decision was rejected.");
            await afterMutation("Appeal decision recorded.");
        } catch (err) {
            onToast(err instanceof Error ? err.message : "The appeal decision failed.", "error");
        } finally {
            setBusy(null);
        }
    };

    const withdraw = async () => {
        setBusy("withdraw");
        try {
            const res = await fetch(`/api/complaints/${encodeURIComponent(reference)}/withdraw`, {
                method: "POST"
            });
            const data = await readJson(res);
            if (!res.ok || !data.ok) throw new Error(data.error || "The withdrawal was rejected.");
            await afterMutation("Complaint withdrawn. The history is retained.");
        } catch (err) {
            onToast(err instanceof Error ? err.message : "The withdrawal failed.", "error");
        } finally {
            setBusy(null);
        }
    };

    return (
        <aside className="case-review" aria-label={`Complaint ${reference}`}>
            <div className="case-review-head">
                <div>
                    <span className="eyebrow">Complaint</span>
                    <h2>{reference}</h2>
                </div>
                <div className="review-head-actions">
                    {detail && (
                        <span className={`pill ${caseTone(detail.complaint.state)}`}>
                            {caseStateLabel(detail.complaint.state)}
                        </span>
                    )}
                    <button
                        className="icon-btn case-close"
                        onClick={onClose}
                        aria-label="Close complaint"
                        type="button"
                    >
                        <X />
                    </button>
                </div>
            </div>

            <div className="case-review-body">
                {loading && (
                    <div className="empty">
                        <span className="spinner" aria-hidden="true" />
                        <p>Loading the complaint thread…</p>
                    </div>
                )}

                {error && !loading && (
                    <div className="notice danger" role="alert">
                        <AlertCircle />
                        <span>{error}</span>
                    </div>
                )}

                {detail && !loading && (
                    <>
                        <dl className="meta-grid">
                            <div>
                                <dt>Order</dt>
                                <dd>{detail.complaint.orderId}</dd>
                            </div>
                            <div>
                                <dt>Order state</dt>
                                <dd>{orderStateLabel(detail.complaint.orderState)}</dd>
                            </div>
                            <div>
                                <dt>Buyer</dt>
                                <dd>{detail.complaint.buyer}</dd>
                            </div>
                            <div>
                                <dt>Filed by</dt>
                                <dd>{detail.complaint.reporterName}</dd>
                            </div>
                            <div>
                                <dt>Category</dt>
                                <dd>
                                    {detail.complaint.complaintCategory
                                        ? complaintCategoryLabel(detail.complaint.complaintCategory)
                                        : "Not classified"}
                                </dd>
                            </div>
                            <div>
                                <dt>Requested outcome</dt>
                                <dd>
                                    {detail.complaint.desiredOutcome
                                        ? desiredOutcomeLabel(detail.complaint.desiredOutcome)
                                        : "Not stated"}
                                </dd>
                            </div>
                            <div>
                                <dt>Severity</dt>
                                <dd>
                                    <span className={`pill ${severityTone(detail.complaint.severity)}`}>
                                        {detail.complaint.severity}
                                    </span>
                                </dd>
                            </div>
                            <div>
                                <dt>Last activity</dt>
                                <dd>{formatDateTime(detail.complaint.lastActivityAt)}</dd>
                            </div>
                        </dl>

                        <p className="section-label">Reported issue</p>
                        <p className="remark">{detail.complaint.remark}</p>

                        {(detail.complaint.responsibility || detail.complaint.resolutionSummary) && (
                            <>
                                <p className="section-label">Resolution</p>
                                <div className="resolution-block">
                                    {detail.complaint.responsibility && (
                                        <div className="resolution-row">
                                            <span>Responsibility</span>
                                            <strong>{responsibilityLabel(detail.complaint.responsibility)}</strong>
                                        </div>
                                    )}
                                    {detail.complaint.resolutionSummary && (
                                        <p className="resolution-copy">{detail.complaint.resolutionSummary}</p>
                                    )}
                                    <p className="cell-sub">
                                        Recorded {formatDateTime(detail.complaint.updatedAt)} · decision v
                                        {detail.complaint.version}
                                    </p>
                                </div>
                            </>
                        )}

                        {detail.appeals.length > 0 && (
                            <>
                                <p className="section-label">Appeals</p>
                                <ul className="appeal-list">
                                    {detail.appeals.map((appeal) => (
                                        <li key={appeal.id}>
                                            <div className="appeal-head">
                                                <span className={`pill ${appeal.state === "OPEN" ? "warn" : appeal.state === "OVERTURNED" ? "accent" : "neutral"}`}>
                                                    {appeal.state === "OPEN"
                                                        ? "Waiting for review"
                                                        : appeal.state === "OVERTURNED"
                                                            ? "Overturned"
                                                            : "Upheld"}
                                                </span>
                                                <span className="cell-sub">{formatDateTime(appeal.createdAt)}</span>
                                            </div>
                                            <p className="appeal-reason">{appeal.reason}</p>
                                            {appeal.decisionNote && (
                                                <p className="cell-sub">Decision note: {appeal.decisionNote}</p>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}

                        <p className="section-label">
                            Conversation
                            <span className="cell-sub">{detail.messages.length} messages</span>
                        </p>
                        {detail.messages.length === 0 ? (
                            <div className="empty compact">
                                <p>No replies yet. The thread starts with the report above.</p>
                            </div>
                        ) : (
                            <ul className="thread">
                                {detail.messages.map((message) => (
                                    <li className={`thread-item is-${message.authorRole}`} key={message.id}>
                                        <div className="thread-head">
                                            <strong>{message.authorName}</strong>
                                            <span>{formatDateTime(message.createdAt)}</span>
                                        </div>
                                        <p className="thread-body">{message.body}</p>
                                    </li>
                                ))}
                            </ul>
                        )}

                        {detail.access.canReply && (
                            <div className="reply-box">
                                <label className="sr-only" htmlFor={`reply-${reference}`}>
                                    Reply to this complaint
                                </label>
                                <textarea
                                    id={`reply-${reference}`}
                                    name="complaintReply"
                                    value={reply}
                                    maxLength={2000}
                                    placeholder="Respond with facts the other side and the reviewer can verify."
                                    onChange={(event) => setReply(event.target.value)}
                                />
                                <div className="reply-actions">
                                    <label className="btn btn-ghost btn-sm file-btn">
                                        <Paperclip />
                                        {busy === "evidence" ? "Uploading…" : "Attach evidence"}
                                        <input
                                            ref={fileRef}
                                            type="file"
                                            accept="image/png,image/jpeg,image/webp,application/pdf"
                                            disabled={busy !== null}
                                            onChange={(event) => {
                                                const file = event.target.files?.[0];
                                                if (file) void uploadEvidence(file);
                                            }}
                                        />
                                    </label>
                                    <button
                                        className="btn btn-primary btn-sm"
                                        disabled={busy !== null || reply.trim().length === 0}
                                        onClick={() => void sendReply()}
                                        type="button"
                                    >
                                        <Send />
                                        {busy === "reply" ? "Sending…" : "Send reply"}
                                    </button>
                                </div>
                                <p className="cell-sub">
                                    Image or PDF, up to 5 MB. Each side can attach six files.
                                </p>
                            </div>
                        )}

                        <p className="section-label">
                            Evidence
                            <span className="cell-sub">{detail.evidence.length} files</span>
                        </p>
                        {detail.evidence.length === 0 ? (
                            <div className="empty compact">
                                <p>No evidence has been attached by either side.</p>
                            </div>
                        ) : (
                            <ul className="evidence-grid">
                                {detail.evidence.map((item) => (
                                    <li className="evidence-card" key={item.id}>
                                        {item.contentType.startsWith("image/") ? (
                                            <a href={item.url} target="_blank" rel="noreferrer" className="evidence-thumb">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img src={item.url} alt={item.fileName} loading="lazy" />
                                            </a>
                                        ) : (
                                            <a href={item.url} target="_blank" rel="noreferrer" className="evidence-thumb is-file">
                                                <FileText aria-hidden="true" />
                                                <span>PDF</span>
                                            </a>
                                        )}
                                        <span className="evidence-name" title={item.fileName}>
                                            {item.fileName}
                                        </span>
                                        <span className="cell-sub">
                                            {item.uploadedByName} · {formatBytes(item.byteSize)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}

                        <p className="section-label">Audit history</p>
                        <ol className="audit-list">
                            {detail.events.map((event) => (
                                <li key={event.id}>
                                    <span className="audit-dot" aria-hidden="true" />
                                    <div>
                                        <p className="audit-summary">{event.summary}</p>
                                        <p className="cell-sub">
                                            {event.actorName} · {formatDateTime(event.createdAt)}
                                        </p>
                                    </div>
                                </li>
                            ))}
                        </ol>

                        {role === "admin" && (
                            <>
                                <p className="section-label">
                                    Reviewer assistance
                                    <Sparkles size={13} aria-hidden="true" />
                                </p>
                                <div className="ai-block">
                                    <div className="ai-line">
                                        <span>Suggested topic</span>
                                        <strong>{detail.assist.suggestion.label}</strong>
                                    </div>
                                    <div className="confidence">
                                        <div className="confidence-bar">
                                            <span
                                                style={{
                                                    width: `${Math.round(detail.assist.suggestion.confidence * 100)}%`
                                                }}
                                            />
                                        </div>
                                        <p className="confidence-note">
                                            Rule confidence {Math.round(detail.assist.suggestion.confidence * 100)}% ·{" "}
                                            {detail.assist.engine}
                                        </p>
                                    </div>
                                    <p className="ai-rationale">{detail.assist.suggestion.rationale}</p>
                                    {detail.assist.suggestion.signals.length > 0 && (
                                        <ul className="signal-list">
                                            {detail.assist.suggestion.signals.map((signal) => (
                                                <li key={signal}>{signal}</li>
                                            ))}
                                        </ul>
                                    )}
                                    <p className="ai-line">
                                        <span>Evidence summary</span>
                                    </p>
                                    <p className="ai-rationale">{detail.assist.evidenceSummary}</p>
                                    {detail.assist.missingInformation.length > 0 && (
                                        <>
                                            <p className="ai-line">
                                                <span>Missing information</span>
                                            </p>
                                            <ul className="signal-list">
                                                {detail.assist.missingInformation.map((item) => (
                                                    <li key={item}>{item}</li>
                                                ))}
                                            </ul>
                                        </>
                                    )}
                                    <p className="ai-line">
                                        <span>Review checklist</span>
                                    </p>
                                    <ul className="signal-list">
                                        {detail.assist.reviewerChecklist.map((item) => (
                                            <li key={item}>{item}</li>
                                        ))}
                                    </ul>
                                    <p className="confidence-note">{detail.assist.disclaimer}</p>
                                </div>
                            </>
                        )}

                        {detail.access.canResolve && (
                            <div className="decision">
                                <p className="section-label">
                                    <Scale size={13} aria-hidden="true" />
                                    Independent decision
                                </p>
                                <div className="field">
                                    <label htmlFor={`responsibility-${reference}`}>Responsibility</label>
                                    <select
                                        id={`responsibility-${reference}`}
                                        name="responsibility"
                                        value={resolution.responsibility}
                                        onChange={(event) =>
                                            setResolution((prev) => ({
                                                ...prev,
                                                responsibility: event.target.value as Responsibility
                                            }))
                                        }
                                    >
                                        {RESPONSIBILITIES.map((item) => (
                                            <option key={item} value={item}>
                                                {responsibilityLabel(item)}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="field">
                                    <label htmlFor={`summary-${reference}`}>Resolution summary</label>
                                    <textarea
                                        id={`summary-${reference}`}
                                        name="resolutionSummary"
                                        value={resolution.summary}
                                        maxLength={1000}
                                        placeholder="Explain the evidence that supports this decision."
                                        onChange={(event) =>
                                            setResolution((prev) => ({ ...prev, summary: event.target.value }))
                                        }
                                    />
                                </div>
                                <div className="decision-actions">
                                    <button
                                        className="btn btn-primary"
                                        disabled={busy !== null || resolution.summary.trim().length < 20}
                                        onClick={() => void resolveComplaint()}
                                        type="button"
                                    >
                                        <CheckCircle2 />
                                        {busy === "resolve" ? "Recording…" : "Resolve complaint"}
                                    </button>
                                    {detail.access.canWithdraw && (
                                        <button
                                            className="btn btn-secondary"
                                            disabled={busy !== null}
                                            onClick={() => void withdraw()}
                                            type="button"
                                        >
                                            {busy === "withdraw" ? "Withdrawing…" : "Withdraw"}
                                        </button>
                                    )}
                                </div>
                                <p className="cell-sub">
                                    Responsibility is a human decision. Rules and AI never assign blame.
                                </p>
                            </div>
                        )}

                        {detail.access.canAppeal && (
                            <div className="decision">
                                <p className="section-label">Appeal this decision</p>
                                <div className="field">
                                    <label htmlFor={`appeal-${reference}`}>Why should it be reviewed?</label>
                                    <textarea
                                        id={`appeal-${reference}`}
                                        name="appealReason"
                                        value={appealReason}
                                        maxLength={1000}
                                        placeholder="Point to evidence or a fact the decision did not consider."
                                        onChange={(event) => setAppealReason(event.target.value)}
                                    />
                                </div>
                                <div className="decision-actions">
                                    <button
                                        className="btn btn-secondary"
                                        disabled={busy !== null || appealReason.trim().length < 20}
                                        onClick={() => void fileAppeal()}
                                        type="button"
                                    >
                                        {busy === "appeal" ? "Filing…" : "File appeal"}
                                    </button>
                                </div>
                            </div>
                        )}

                        {role === "admin" && detail.complaint.state === "APPEALED" && (
                            <div className="decision">
                                <p className="section-label">Decide the appeal</p>
                                <div className="field">
                                    <label htmlFor={`decision-${reference}`}>Decision</label>
                                    <select
                                        id={`decision-${reference}`}
                                        name="appealDecision"
                                        value={decision.decision}
                                        onChange={(event) =>
                                            setDecision((prev) => ({
                                                ...prev,
                                                decision: event.target.value as "UPHELD" | "OVERTURNED"
                                            }))
                                        }
                                    >
                                        <option value="UPHELD">Uphold the original resolution</option>
                                        <option value="OVERTURNED">Overturn with a new resolution</option>
                                    </select>
                                </div>
                                {decision.decision === "OVERTURNED" && (
                                    <>
                                        <div className="field">
                                            <label htmlFor={`appeal-responsibility-${reference}`}>
                                                New responsibility
                                            </label>
                                            <select
                                                id={`appeal-responsibility-${reference}`}
                                                name="appealResponsibility"
                                                value={decision.responsibility}
                                                onChange={(event) =>
                                                    setDecision((prev) => ({
                                                        ...prev,
                                                        responsibility: event.target.value as Responsibility
                                                    }))
                                                }
                                            >
                                                {RESPONSIBILITIES.map((item) => (
                                                    <option key={item} value={item}>
                                                        {responsibilityLabel(item)}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                        <div className="field">
                                            <label htmlFor={`appeal-summary-${reference}`}>Replacement summary</label>
                                            <textarea
                                                id={`appeal-summary-${reference}`}
                                                name="appealSummary"
                                                value={decision.summary}
                                                maxLength={1000}
                                                onChange={(event) =>
                                                    setDecision((prev) => ({ ...prev, summary: event.target.value }))
                                                }
                                            />
                                        </div>
                                    </>
                                )}
                                <div className="field">
                                    <label htmlFor={`appeal-note-${reference}`}>Decision note</label>
                                    <textarea
                                        id={`appeal-note-${reference}`}
                                        name="appealNote"
                                        value={decision.note}
                                        maxLength={1000}
                                        placeholder="Record the reasoning that settles the appeal."
                                        onChange={(event) =>
                                            setDecision((prev) => ({ ...prev, note: event.target.value }))
                                        }
                                    />
                                </div>
                                <div className="decision-actions">
                                    <button
                                        className="btn btn-primary"
                                        disabled={busy !== null || decision.note.trim().length < 10}
                                        onClick={() => void decideAppeal()}
                                        type="button"
                                    >
                                        <ShieldCheck />
                                        {busy === "decision" ? "Saving…" : "Record decision"}
                                    </button>
                                </div>
                            </div>
                        )}

                        {detail.complaint.state === "WITHDRAWN" && (
                            <div className="notice info" style={{ marginTop: 14 }}>
                                <AlertCircle />
                                <span>
                                    This complaint was withdrawn. The thread and its audit trail remain visible to
                                    both parties and the platform.
                                </span>
                            </div>
                        )}
                    </>
                )}
            </div>
        </aside>
    );
}