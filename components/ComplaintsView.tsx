"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ClipboardCheck, Plus, ShieldCheck, X } from "lucide-react";
import type { Complaint, Order, Role } from "@/lib/demo";
import {
    COMPLAINT_CATEGORIES,
    DESIRED_OUTCOMES,
    SEVERITIES,
    type ComplaintCategory,
    type DesiredOutcome,
    type Severity
} from "@/lib/complaints";
import {
    caseStateLabel,
    caseTone,
    complaintCategoryLabel,
    desiredOutcomeLabel,
    formatDateTime
} from "@/lib/format";
import { ComplaintDetailPanel } from "./ComplaintDetailPanel";
import { PageHeading } from "./PageHeading";

type Filter = "all" | "OPEN" | "IN_REVIEW" | "APPEALED" | "RESOLVED" | "WITHDRAWN";

type Toast = (message: string, kind?: "success" | "error") => void;

const OPEN_STATES: Complaint["state"][] = ["OPEN", "IN_REVIEW", "APPEALED"];

const isDesktopWorkspace = () =>
    typeof window !== "undefined" && window.matchMedia("(min-width: 1121px)").matches;

export function ComplaintsView({
    role,
    complaints,
    orders,
    initialOrderId,
    focusRef,
    onFocusConsumed,
    onOrderFocusConsumed,
    onChanged,
    onToast
}: {
    role: Role;
    complaints: Complaint[];
    orders: Order[];
    initialOrderId: string | null;
    focusRef: string | null;
    onFocusConsumed: () => void;
    onOrderFocusConsumed: () => void;
    onChanged: () => void;
    onToast: Toast;
}) {
    const [filter, setFilter] = useState<Filter>("all");
    const [selected, setSelected] = useState<string | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    // The order that asked for the form is kept locally, because the parent
    // clears its focus request as soon as this view has consumed it.
    const [requestedOrderId, setRequestedOrderId] = useState<string | null>(null);

    const filtered = useMemo(
        () =>
            complaints.filter((item) => {
                if (filter === "all") return true;
                return item.state === filter;
            }),
        [complaints, filter]
    );

    const canFile = role === "buyer" || role === "merchant";

    // Open the first thread on wide workspaces; narrow screens start on the queue.
    useEffect(() => {
        if (!isDesktopWorkspace()) return;
        if (selected && complaints.some((item) => item.id === selected)) return;
        const next = filtered[0] ?? null;
        setSelected(next ? next.id : null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [complaints, filter]);

    // A notification or an order action can ask for a specific thread.
    useEffect(() => {
        if (!focusRef) return;
        setFilter("all");
        setSelected(focusRef);
        onFocusConsumed();
    }, [focusRef, onFocusConsumed]);

    // "Report an issue" from an order page opens the form for that order, then
    // the request is consumed so a later visit starts on the queue instead.
    useEffect(() => {
        if (!initialOrderId) return;
        setRequestedOrderId(initialOrderId);
        setFormOpen(true);
        onOrderFocusConsumed();
    }, [initialOrderId, onOrderFocusConsumed]);

    const openCount = complaints.filter((item) => OPEN_STATES.includes(item.state)).length;
    const active = complaints.find((item) => item.id === selected) ?? null;

    return (
        <>
            <PageHeading
                eyebrow={role === "admin" ? "Independent review" : "Two-way resolution"}
                title={role === "admin" ? "Complaint review queue" : "Complaints & disputes"}
                description={
                    role === "admin"
                        ? "Both sides submit evidence and counter-evidence. Only a human reviewer records responsibility, and every decision can be appealed."
                        : "Report a problem, answer the other side and follow the timestamped record until a human decision closes it."
                }
                meta={[
                    { label: "Threads", value: String(complaints.length) },
                    { label: "Open", value: String(openCount) }
                ]}
            >
                {canFile && (
                    <button className="btn btn-primary" onClick={() => setFormOpen(true)} type="button">
                        <Plus />
                        Report an issue
                    </button>
                )}
            </PageHeading>

            <div className="notice info" style={{ marginBottom: 12 }}>
                <ShieldCheck />
                <span>
                    <strong>Two-way record.</strong> Buyers and sellers can both file, reply and attach
                    evidence. An unresolved complaint never affects trust; only a human decision does.
                </span>
            </div>

            <div className="toolbar">
                <div className="toolbar-left">
                    <div className="segmented" role="group" aria-label="Filter complaints by state">
                        <button aria-pressed={filter === "all"} onClick={() => setFilter("all")} type="button">
                            All
                            <span className="count">{complaints.length}</span>
                        </button>
                        {(["OPEN", "IN_REVIEW", "APPEALED", "RESOLVED", "WITHDRAWN"] as const).map((state) => {
                            const count = complaints.filter((item) => item.state === state).length;
                            return (
                                <button
                                    key={state}
                                    aria-pressed={filter === state}
                                    onClick={() => setFilter(state)}
                                    type="button"
                                >
                                    {caseStateLabel(state)}
                                    <span className="count">{count}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
                <div className="toolbar-right">
                    <p className="scope-note">
                        Ordered by last activity · every reply is server-checked
                    </p>
                </div>
            </div>

            <div className="case-layout">
                <section className="panel case-queue" aria-label="Complaint queue">
                    <div className="panel-head">
                        <div>
                            <h2 className="panel-title">
                                {role === "admin" ? "Review queue" : "Your complaint threads"}
                            </h2>
                            <p className="panel-sub">
                                {filtered.length} {filtered.length === 1 ? "thread" : "threads"} shown
                            </p>
                        </div>
                        <span className={`pill ${openCount > 0 ? "warn" : "ok"}`}>{openCount} open</span>
                    </div>

                    {filtered.length === 0 ? (
                        <div className="empty">
                            <ClipboardCheck aria-hidden="true" />
                            <p>
                                {complaints.length === 0
                                    ? canFile
                                        ? "No complaints yet. Report an issue from an order when something goes wrong."
                                        : "No complaints have been filed yet."
                                    : "No complaints match this filter."}
                            </p>
                            {complaints.length === 0 && canFile && (
                                <button className="btn btn-secondary btn-sm" onClick={() => setFormOpen(true)} type="button">
                                    <Plus />
                                    Report an issue
                                </button>
                            )}
                        </div>
                    ) : (
                        <ul>
                            {filtered.map((item) => (
                                <li key={item.id}>
                                    <button
                                        className="case-row complaint-row"
                                        aria-current={active?.id === item.id ? "true" : undefined}
                                        onClick={() => setSelected(item.id)}
                                        type="button"
                                    >
                                        <span className="case-row-main">
                                            <span className="case-row-title">
                                                <span>{item.subject}</span>
                                                {item.hasOpenAppeal && <span className="pill danger plain">Appeal</span>}
                                            </span>
                                            <span className="case-row-meta">
                                                {item.id} · {item.orderId} · {item.reporterRole === "buyer" ? "Buyer" : "Seller"} ·{" "}
                                                {formatDateTime(item.lastActivityAt)}
                                            </span>
                                        </span>
                                        <span className="case-row-side">
                                            <strong>
                                                {item.complaintCategory
                                                    ? complaintCategoryLabel(item.complaintCategory)
                                                    : "Not classified"}
                                            </strong>
                                            {item.messageCount} replies · {item.evidenceCount} files
                                        </span>
                                        <span className={`pill ${caseTone(item.state)}`}>
                                            {caseStateLabel(item.state)}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>

                {active && (
                    <>
                        <button
                            className="scrim sheet-scrim"
                            aria-label="Close complaint"
                            onClick={() => setSelected(null)}
                            type="button"
                        />
                        <ComplaintDetailPanel
                            key={active.id}
                            reference={active.id}
                            role={role}
                            onClose={() => setSelected(null)}
                            onChanged={onChanged}
                            onToast={onToast}
                        />
                    </>
                )}
            </div>

            {formOpen && canFile && (
                <ComplaintForm
                    role={role}
                    orders={orders}
                    complaints={complaints}
                    initialOrderId={requestedOrderId}
                    onClose={() => {
                        setFormOpen(false);
                        setRequestedOrderId(null);
                    }}
                    onCreated={(reference) => {
                        setFormOpen(false);
                        setRequestedOrderId(null);
                        setFilter("all");
                        setSelected(reference);
                        onChanged();
                    }}
                    onToast={onToast}
                />
            )}
        </>
    );
}

function ComplaintForm({
    role,
    orders,
    complaints,
    initialOrderId,
    onClose,
    onCreated,
    onToast
}: {
    role: Role;
    orders: Order[];
    complaints: Complaint[];
    initialOrderId: string | null;
    onClose: () => void;
    onCreated: (reference: string) => void;
    onToast: Toast;
}) {
    const reporterRole = role === "buyer" ? "buyer" : "seller";

    const eligibleOrders = useMemo(
        () =>
            orders.filter(
                (order) =>
                    !complaints.some(
                        (item) =>
                            item.orderId === order.id &&
                            item.reporterRole === reporterRole &&
                            OPEN_STATES.includes(item.state)
                    )
            ),
        [orders, complaints, reporterRole]
    );

    const [orderId, setOrderId] = useState(
        initialOrderId && eligibleOrders.some((order) => order.id === initialOrderId)
            ? initialOrderId
            : (eligibleOrders[0]?.id ?? "")
    );
    const [category, setCategory] = useState<ComplaintCategory>("NOT_RECEIVED");
    const [desiredOutcome, setDesiredOutcome] = useState<DesiredOutcome>("RETRY_DELIVERY");
    const [severity, setSeverity] = useState<Severity>("MEDIUM");
    const [subject, setSubject] = useState("");
    const [description, setDescription] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await fetch("/api/complaints", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    orderId,
                    category,
                    desiredOutcome,
                    severity,
                    subject: subject.trim() || undefined,
                    description
                })
            });
            const data = (await res.json()) as {
                ok?: boolean;
                complaint?: Complaint;
                error?: string;
            };
            if (!res.ok || !data.ok || !data.complaint) {
                throw new Error(data.error || "The complaint could not be filed.");
            }
            onToast(`Complaint ${data.complaint.id} filed. The other side has been notified.`);
            onCreated(data.complaint.id);
        } catch (err) {
            setError(err instanceof Error ? err.message : "The complaint could not be filed.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <button className="scrim sheet-scrim is-open" aria-label="Close form" onClick={onClose} type="button" />
            <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="complaint-form-title">
                <div className="sheet-head">
                    <div>
                        <p className="eyebrow">New complaint</p>
                        <h2 id="complaint-form-title">Report an issue</h2>
                        <p className="panel-sub">
                            {reporterRole === "buyer"
                                ? "Filed against one of your orders. The store is notified immediately."
                                : "Filed against an order in your store. The buyer is notified immediately."}
                        </p>
                    </div>
                    <button className="icon-btn" onClick={onClose} aria-label="Close form" type="button">
                        <X />
                    </button>
                </div>
                <div className="sheet-body">
                    {eligibleOrders.length === 0 ? (
                        <div className="notice">
                            <AlertCircle />
                            <span>
                                Every eligible order already has an open complaint from your side. Close or
                                withdraw it before filing another.
                            </span>
                        </div>
                    ) : (
                        <form
                            className="form-grid"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void submit();
                            }}
                        >
                            <div className="field full">
                                <label htmlFor="complaint-order">Order</label>
                                <select
                                    id="complaint-order"
                                    name="orderId"
                                    value={orderId}
                                    onChange={(event) => setOrderId(event.target.value)}
                                    required
                                >
                                    {eligibleOrders.map((order) => (
                                        <option key={order.id} value={order.id}>
                                            {order.id} · {order.item}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="field">
                                <label htmlFor="complaint-category">Category</label>
                                <select
                                    id="complaint-category"
                                    name="category"
                                    value={category}
                                    onChange={(event) => setCategory(event.target.value as ComplaintCategory)}
                                >
                                    {COMPLAINT_CATEGORIES.map((item) => (
                                        <option key={item} value={item}>
                                            {complaintCategoryLabel(item)}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="field">
                                <label htmlFor="complaint-outcome">Desired outcome</label>
                                <select
                                    id="complaint-outcome"
                                    name="desiredOutcome"
                                    value={desiredOutcome}
                                    onChange={(event) => setDesiredOutcome(event.target.value as DesiredOutcome)}
                                >
                                    {DESIRED_OUTCOMES.map((item) => (
                                        <option key={item} value={item}>
                                            {desiredOutcomeLabel(item)}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="field">
                                <label htmlFor="complaint-severity">Severity</label>
                                <select
                                    id="complaint-severity"
                                    name="severity"
                                    value={severity}
                                    onChange={(event) => setSeverity(event.target.value as Severity)}
                                >
                                    {SEVERITIES.map((item) => (
                                        <option key={item} value={item}>
                                            {item}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="field">
                                <label htmlFor="complaint-subject">Subject</label>
                                <input
                                    id="complaint-subject"
                                    name="subject"
                                    value={subject}
                                    maxLength={120}
                                    placeholder="Optional short title"
                                    onChange={(event) => setSubject(event.target.value)}
                                />
                            </div>
                            <div className="field full">
                                <label htmlFor="complaint-description">What happened?</label>
                                <textarea
                                    id="complaint-description"
                                    name="description"
                                    value={description}
                                    maxLength={1500}
                                    minLength={20}
                                    required
                                    placeholder="Describe the facts: what was expected, what arrived and when. At least 20 characters."
                                    onChange={(event) => setDescription(event.target.value)}
                                />
                                <span className="cell-sub">
                                    {description.trim().length}/1500 · evidence can be attached after filing.
                                </span>
                            </div>

                            {error && (
                                <div className="field full">
                                    <div className="notice danger" role="alert">
                                        <AlertCircle />
                                        <span>{error}</span>
                                    </div>
                                </div>
                            )}

                            <div className="field full sheet-actions">
                                <button
                                    className="btn btn-secondary"
                                    onClick={onClose}
                                    disabled={busy}
                                    type="button"
                                >
                                    Cancel
                                </button>
                                <button
                                    className="btn btn-primary"
                                    disabled={busy || description.trim().length < 20}
                                    type="submit"
                                >
                                    {busy ? "Filing…" : "File complaint"}
                                </button>
                            </div>
                        </form>
                    )}
                </div>
            </div>
        </>
    );
}