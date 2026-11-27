"use client";

import { Fragment, useEffect, useState } from "react";
import { ChevronRight, Flag, Link2, Search, Star } from "lucide-react";
import { type Order, type OrderState, type Role } from "@/lib/demo";
import {
  ORDER_STATES,
  availableOrderActions,
  type ActionRule,
  type ActorRole
} from "@/lib/fulfillment";
import { formatDateTime, money, orderStateLabel, orderTone } from "@/lib/format";
import { OrderActionDialog, type ActionSubmitDetails } from "./OrderActionDialog";
import { OrderEvents } from "./OrderEvents";
import { PageHeading, type View } from "./PageHeading";

const toneClass: Record<ActionRule["tone"], string> = {
  primary: "btn-primary",
  secondary: "btn-secondary",
  ghost: "btn-ghost",
  danger: "btn-danger"
};

function dimensionPills(order: Order) {
  const pills: { label: string; tone: string }[] = [];
  if (order.paymentState) {
    pills.push({
      label: `Payment · ${order.paymentState.toLowerCase().replace(/_/g, " ")}`,
      tone:
        order.paymentState === "SETTLED"
          ? "ok"
          : order.paymentState === "REFUND_DUE"
            ? "warn"
            : "neutral"
    });
  }
  if (order.reconciliationState) {
    pills.push({
      label: `Reconciliation · ${order.reconciliationState.toLowerCase()}`,
      tone:
        order.reconciliationState === "MATCHED"
          ? "ok"
          : order.reconciliationState === "EXCEPTION"
            ? "danger"
            : "neutral"
    });
  }
  if (order.inventoryState && order.inventoryState !== "NONE") {
    pills.push({
      label: `Stock · ${order.inventoryState.toLowerCase()}`,
      tone: order.inventoryState === "RELEASED" ? "warn" : "neutral"
    });
  }
  if (order.disputeState && order.disputeState !== "NONE") {
    pills.push({
      label: `Dispute · ${order.disputeState.toLowerCase()}`,
      tone: order.disputeState === "OPEN" ? "danger" : "ok"
    });
  }
  return pills;
}

export function OrdersView({
  role,
  orders,
  onAction,
  onNavigate,
  busyId,
  onReportIssue,
  onWriteReview,
  focusOrderRef,
  onFocusConsumed
}: {
  role: Role;
  orders: Order[];
  onAction: (
    action: string,
    id: string,
    version?: number,
    details?: ActionSubmitDetails
  ) => Promise<boolean | void>;
  onNavigate?: (view: View) => void;
  busyId?: string | null;
  onReportIssue?: (orderId: string) => void;
  onWriteReview?: (orderId: string) => void;
  focusOrderRef?: string | null;
  onFocusConsumed?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<"all" | OrderState>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ order: Order; action: string } | null>(null);

  useEffect(() => {
    if (!focusOrderRef) return;
    setExpandedId(focusOrderRef);
    onFocusConsumed?.();
  }, [focusOrderRef, onFocusConsumed]);

  const actorRole = role === "merchant" || role === "buyer" ? (role as ActorRole) : null;

  const searched = orders.filter((order) =>
    `${order.id} ${order.buyer} ${order.phone} ${order.item} ${order.courier ?? ""} ${order.waybill ?? ""
      }`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );
  const filtered = stateFilter === "all" ? searched : searched.filter((o) => o.state === stateFilter);
  const filteredValue = filtered.reduce((sum, order) => sum + order.total, 0);
  const presentStates = ORDER_STATES.filter((state) => orders.some((o) => o.state === state));

  const confirmDialog = async (details: ActionSubmitDetails) => {
    if (!dialog) return;
    const ok = await onAction(
      dialog.action,
      dialog.order.id,
      dialog.order.version,
      details
    );
    if (ok !== false) setDialog(null);
  };

  return (
    <>
      <PageHeading
        eyebrow={role === "finance" ? "Delivery report" : "Order operations"}
        title="Orders & delivery"
        description="Every status change is checked on the server, written to an immutable history, and protected by an optimistic version, so two people cannot overwrite the same parcel state."
        meta={[
          { label: "In scope", value: String(orders.length) },
          { label: "Order value", value: money(orders.reduce((sum, o) => sum + o.total, 0)) }
        ]}
      >
        {role === "merchant" && onNavigate && (
          <button className="btn btn-secondary" onClick={() => onNavigate("catalog")} type="button">
            <Link2 />
            Share checkout link
          </button>
        )}
      </PageHeading>

      <div className="toolbar">
        <div className="toolbar-left">
          <div className="segmented" role="group" aria-label="Filter by order state">
            <button
              aria-pressed={stateFilter === "all"}
              onClick={() => setStateFilter("all")}
              type="button"
            >
              All
              <span className="count">{orders.length}</span>
            </button>
            {presentStates.map((state) => (
              <button
                key={state}
                aria-pressed={stateFilter === state}
                onClick={() => setStateFilter(state)}
                type="button"
              >
                {orderStateLabel(state)}
                <span className="count">{orders.filter((o) => o.state === state).length}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="toolbar-right">
          <p className="scope-note">
            Showing <strong>{filtered.length}</strong> of {orders.length} ·{" "}
            <strong>{money(filteredValue)}</strong>
          </p>
          <div className="search-field">
            <Search aria-hidden="true" />
            <input
              id="orders-search"
              name="ordersSearch"
              aria-label="Search order, buyer, phone, or waybill"
              placeholder="Search order, buyer, waybill"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>
      </div>

      <section className="panel" aria-label="Orders">
        <div className="table-wrap">
          <table className="data orders">
            <thead>
              <tr>
                <th scope="col">Order / item</th>
                <th scope="col" className="col-buyer">
                  Buyer
                </th>
                <th scope="col" className="num">
                  Total
                </th>
                <th scope="col" className="col-courier">
                  Courier / waybill
                </th>
                <th scope="col">State</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((order) => {
                const isOpen = expandedId === order.id;
                const actions = actorRole ? availableOrderActions(actorRole, order.state) : [];
                const pills = dimensionPills(order);
                return (
                  <Fragment key={order.id}>
                    <tr data-order={order.id} data-state={order.state}>
                      <td>
                        <button
                          className="row-link"
                          aria-expanded={isOpen}
                          aria-controls={`order-detail-${order.id}`}
                          onClick={() => setExpandedId(isOpen ? null : order.id)}
                          type="button"
                        >
                          <ChevronRight aria-hidden="true" />
                          {order.id}
                        </button>
                        <span className="cell-sub">{order.item}</span>
                      </td>
                      <td className="col-buyer">
                        <span className="cell-main" style={{ fontVariantNumeric: "normal" }}>
                          {order.buyer}
                        </span>
                        <span className="cell-sub">{order.phone}</span>
                      </td>
                      <td className="num nowrap">{money(order.total)}</td>
                      <td className="col-courier">
                        {order.courier ? (
                          <>
                            <span className="cell-main" style={{ fontVariantNumeric: "normal" }}>
                              {order.courier}
                            </span>
                            <span className="cell-sub mono">{order.waybill}</span>
                          </>
                        ) : (
                          <span className="muted">Not dispatched</span>
                        )}
                      </td>
                      <td>
                        <span className={`pill ${orderTone(order.state)}`}>
                          {orderStateLabel(order.state)}
                        </span>
                        {order.address?.city && (
                          <span className="cell-sub">
                            {order.address.city}
                            {order.address.district ? `, ${order.address.district}` : ""}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="row-actions">
                          {actions.map((rule) => (
                            <button
                              key={rule.action}
                              className={`btn ${toneClass[rule.tone]} btn-sm`}
                              data-action={rule.action}
                              data-order={order.id}
                              disabled={busyId === order.id}
                              onClick={() => setDialog({ order, action: rule.action })}
                              type="button"
                            >
                              {busyId === order.id ? "Saving…" : rule.label}
                            </button>
                          ))}
                          {actions.length === 0 && (
                            <span className="cell-sub subtle">
                              v{order.version ?? 1} · {order.updated}
                            </span>
                          )}
                          {onReportIssue && (
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => onReportIssue(order.id)}
                              type="button"
                            >
                              <Flag aria-hidden="true" />
                              Report issue
                            </button>
                          )}
                          {order.state === "DELIVERED" && onWriteReview && (
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => onWriteReview(order.id)}
                              type="button"
                            >
                              <Star aria-hidden="true" />
                              Review buyer
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {isOpen && (
                      <tr className="detail-row">
                        <td colSpan={6}>
                          <div className="order-detail" id={`order-detail-${order.id}`}>
                            <div>
                              <p className="detail-label">Delivery snapshot</p>
                              <p className="detail-value">
                                {order.buyer}
                                <span>{order.phone}</span>
                                <span>{order.address?.line1 ?? "No street line recorded"}</span>
                                {order.address?.line2 && <span>{order.address.line2}</span>}
                                {order.address?.landmark && (
                                  <span>Landmark: {order.address.landmark}</span>
                                )}
                                <span>
                                  {[order.address?.city, order.address?.district]
                                    .filter(Boolean)
                                    .join(", ") || "No city recorded"}
                                  {order.address?.postalCode
                                    ? ` · ${order.address.postalCode}`
                                    : ""}
                                </span>
                                <span>Confirmed {formatDateTime(order.confirmedAt)}</span>
                                {order.cancellationReason && (
                                  <span>Cancelled: {order.cancellationReason}</span>
                                )}
                                {order.rejectionReason && (
                                  <span>Rejected: {order.rejectionReason}</span>
                                )}
                              </p>
                            </div>
                            <div>
                              <p className="detail-label">Parcel & settlement</p>
                              <p className="detail-value">
                                {order.courier ?? "Awaiting courier assignment"}
                                <span>{order.waybill ?? "No waybill yet"}</span>
                                <span>Dispatched {formatDateTime(order.dispatchedAt)}</span>
                                {typeof order.courierChargeMinor === "number" &&
                                  order.courierChargeMinor > 0 && (
                                    <span>
                                      Courier charge {money(order.courierChargeMinor / 100)}
                                    </span>
                                  )}
                                <span>
                                  Delivery attempts: {order.attemptCount ?? 0}
                                  {order.deliveredAt
                                    ? ` · delivered ${formatDateTime(order.deliveredAt)}`
                                    : ""}
                                </span>
                                {order.returnedAt && (
                                  <span>Returned {formatDateTime(order.returnedAt)}</span>
                                )}
                              </p>
                              {pills.length > 0 && (
                                <div className="link-meta">
                                  {pills.map((pill) => (
                                    <span className={`pill ${pill.tone}`} key={pill.label}>
                                      {pill.label}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                            <div>
                              <p className="detail-label">Lines · frozen at confirmation</p>
                              <p className="detail-value">
                                {order.items && order.items.length > 0 ? (
                                  order.items.map((line, index) => (
                                    <span key={`${order.id}-line-${index}`}>
                                      {line.itemName} × {line.quantity} ·{" "}
                                      {money(
                                        (line.lineTotalMinor ??
                                          line.unitPriceMinor * line.quantity) / 100
                                      )}
                                      {line.sku ? ` · ${line.sku}` : ""}
                                    </span>
                                  ))
                                ) : (
                                  <span>{order.item}</span>
                                )}
                                <span>Order total {money(order.total)} · LKR</span>
                                <span>Record version v{order.version ?? 1}</span>
                              </p>
                            </div>
                            <div className="order-events">
                              <p className="detail-label">Immutable order history</p>
                              <OrderEvents events={order.events} />
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6}>
                    <div className="empty">
                      No orders match this view.{" "}
                      {query || stateFilter !== "all" ? "Clear the search or filter." : null}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="panel-foot">
          <span>Currency LKR · addresses and prices are snapshots</span>
          <span>{filtered.length} rows</span>
        </div>
      </section>

      {dialog && (
        <OrderActionDialog
          action={dialog.action}
          orderId={dialog.order.id}
          state={dialog.order.state}
          busy={busyId === dialog.order.id}
          onClose={() => setDialog(null)}
          onConfirmed={confirmDialog}
        />
      )}
    </>
  );
}
