"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { actionRule } from "@/lib/fulfillment";

export type ActionSubmitDetails = {
    reason?: string;
    courier?: string;
    waybill?: string;
    courierChargeMinor?: number;
    dispatchedAt?: string;
    note?: string;
};

const COURIERS = ["Domex", "Pronto", "Koombiyo", "Lanka Post", "Other courier"];

/**
 * Collects the evidence a fulfilment transition requires. The same dialog is
 * used for a dispatch, a rejection, a cancellation and a delivery failure, so
 * every action that stops or moves a parcel explains itself in the audit trail.
 */
export function OrderActionDialog({
    action,
    orderId,
    state,
    busy,
    onClose,
    onConfirmed
}: {
    action: string;
    orderId: string;
    state: string;
    busy?: boolean;
    onClose: () => void;
    onConfirmed: (details: ActionSubmitDetails) => Promise<void> | void;
}) {
    const rule = actionRule(action);
    const [reason, setReason] = useState("");
    const [courier, setCourier] = useState("");
    const [waybill, setWaybill] = useState("");
    const [dispatchDate, setDispatchDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [courierCharge, setCourierCharge] = useState("");
    const [note, setNote] = useState("");
    const [error, setError] = useState("");
    const firstFieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

    useEffect(() => {
        firstFieldRef.current?.focus();
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !busy) onClose();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [busy, onClose]);

    if (!rule) return null;

    const submit = async () => {
        setError("");
        if (rule.requiresReason && reason.trim().length < 3) {
            setError("A short reason is required so the buyer and the audit trail know what happened.");
            return;
        }
        if (rule.requiresShipment) {
            if (courier.trim().length < 2) {
                setError("Enter the courier carrying this parcel.");
                return;
            }
            if (waybill.trim().length < 3) {
                setError("Enter the waybill or tracking reference supplied by the courier.");
                return;
            }
        }

        let courierChargeMinor: number | undefined;
        if (courierCharge.trim().length > 0) {
            const rupees = Number(courierCharge);
            if (!Number.isFinite(rupees) || rupees < 0) {
                setError("Courier charge must be zero or a positive amount in LKR.");
                return;
            }
            courierChargeMinor = Math.round(rupees * 100);
        }

        await onConfirmed({
            reason: reason.trim() || undefined,
            courier: courier.trim() || undefined,
            waybill: waybill.trim() || undefined,
            courierChargeMinor,
            dispatchedAt:
                rule.requiresShipment && dispatchDate
                    ? new Date(`${dispatchDate}T09:00:00`).toISOString()
                    : undefined,
            note: note.trim() || undefined
        });
    };

    return (
        <div className="dialog-scrim" role="presentation" onClick={() => !busy && onClose()}>
            <div
                className="dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="action-dialog-title"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="dialog-head">
                    <div>
                        <p className="eyebrow">Order {orderId}</p>
                        <h2 id="action-dialog-title">{rule.label}</h2>
                        <p className="panel-sub">
                            Current state: {state.replace(/_/g, " ").toLowerCase()}.{" "}
                            {rule.requiresShipment
                                ? "Courier and tracking are recorded manually because no live courier API is connected."
                                : "This change is written to the order's permanent history."}
                        </p>
                    </div>
                    <button
                        className="icon-btn"
                        aria-label="Close dialog"
                        onClick={onClose}
                        disabled={busy}
                        type="button"
                    >
                        <X />
                    </button>
                </div>

                <div className="dialog-body">
                    {rule.requiresShipment && (
                        <div className="form-grid">
                            <div className="field">
                                <label htmlFor="action-courier">Courier</label>
                                <input
                                    id="action-courier"
                                    name="courier"
                                    list="courier-options"
                                    ref={(node) => {
                                        firstFieldRef.current = node;
                                    }}
                                    value={courier}
                                    onChange={(event) => setCourier(event.target.value)}
                                    placeholder="e.g. Domex"
                                    autoComplete="off"
                                />
                                <datalist id="courier-options">
                                    {COURIERS.map((option) => (
                                        <option key={option} value={option} />
                                    ))}
                                </datalist>
                            </div>
                            <div className="field">
                                <label htmlFor="action-waybill">Waybill / tracking reference</label>
                                <input
                                    id="action-waybill"
                                    name="waybill"
                                    value={waybill}
                                    onChange={(event) => setWaybill(event.target.value)}
                                    placeholder="e.g. DX-804921"
                                    autoComplete="off"
                                />
                            </div>
                            <div className="field">
                                <label htmlFor="action-dispatch-date">Dispatch date</label>
                                <input
                                    id="action-dispatch-date"
                                    name="dispatchDate"
                                    type="date"
                                    value={dispatchDate}
                                    max={new Date().toISOString().slice(0, 10)}
                                    onChange={(event) => setDispatchDate(event.target.value)}
                                />
                            </div>
                            <div className="field">
                                <label htmlFor="action-courier-charge">Courier charge (LKR)</label>
                                <input
                                    id="action-courier-charge"
                                    name="courierCharge"
                                    inputMode="decimal"
                                    value={courierCharge}
                                    onChange={(event) => setCourierCharge(event.target.value)}
                                    placeholder="Optional · e.g. 250.00"
                                />
                            </div>
                        </div>
                    )}

                    <div className="field" style={{ marginTop: rule.requiresShipment ? 14 : 0 }}>
                        <label htmlFor="action-reason">
                            {rule.requiresReason ? "Reason (required)" : "Reason (optional)"}
                        </label>
                        <textarea
                            id="action-reason"
                            name="reason"
                            rows={3}
                            ref={(node) => {
                                if (!rule.requiresShipment && !firstFieldRef.current) firstFieldRef.current = node;
                            }}
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                            placeholder={
                                rule.requiresReason
                                    ? "Explain what happened. This is visible to the buyer."
                                    : "Optional note for the order history."
                            }
                        />
                    </div>

                    <div className="field" style={{ marginTop: 14 }}>
                        <label htmlFor="action-note">Internal note (optional)</label>
                        <input
                            id="action-note"
                            name="note"
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                            placeholder="Not shown as the customer-facing reason"
                        />
                    </div>

                    {error && (
                        <div className="notice danger" style={{ marginTop: 14 }} role="alert">
                            <AlertCircle />
                            <span>{error}</span>
                        </div>
                    )}
                </div>

                <div className="dialog-actions">
                    <button className="btn btn-secondary" onClick={onClose} disabled={busy} type="button">
                        Cancel
                    </button>
                    <button
                        className={`btn ${rule.tone === "danger" ? "btn-danger" : "btn-primary"}`}
                        onClick={() => void submit()}
                        disabled={busy}
                        type="button"
                    >
                        {busy ? "Saving…" : rule.label}
                    </button>
                </div>
            </div>
        </div>
    );
}
