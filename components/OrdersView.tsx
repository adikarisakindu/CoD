"use client";

import { Fragment, useState } from "react";
import { ChevronRight, Flag, Link2, Search, Star } from "lucide-react";
import type { Order, OrderState, Role } from "@/lib/demo";
import { money, orderStateLabel, orderTone } from "@/lib/format";
import { PageHeading, type View } from "./PageHeading";

const stateOrder: OrderState[] = [
  "CONFIRMED",
  "APPROVED",
  "DISPATCHED",
  "ATTEMPT_FAILED",
  "DELIVERED",
  "RETURNED"
];

export function OrdersView({
  role,
  orders,
  onAction,
  onNavigate,
  busyId,
  onReportIssue,
  onWriteReview
}: {
  role: Role;
  orders: Order[];
  onAction: (action: string, id: string, version?: number) => Promise<void>;
  onNavigate?: (view: View) => void;
  busyId?: string | null;
  onReportIssue?: (orderId: string) => void;
  onWriteReview?: (orderId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<"all" | OrderState>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const searched = orders.filter((order) =>
    `${order.id} ${order.buyer} ${order.phone} ${order.item} ${order.waybill ?? ""}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );
  const filtered = stateFilter === "all" ? searched : searched.filter((o) => o.state === stateFilter);
  const filteredValue = filtered.reduce((sum, order) => sum + order.total, 0);

  const presentStates = stateOrder.filter((state) => orders.some((o) => o.state === state));

  return (
    <>
      <PageHeading
        eyebrow={role === "finance" ? "Delivery report" : "Order operations"}
        title="Orders & delivery"
        description="Every status change is checked on the server, so two people cannot overwrite the same parcel state."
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
                return (
                  <Fragment key={order.id}>
                    <tr>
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
                            {order.address.city}, {order.address.district}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="row-actions">
                          {order.state === "ATTEMPT_FAILED" && role === "merchant" ? (
                            <button
                              className="btn btn-secondary btn-sm"
                              disabled={busyId === order.id}
                              onClick={() => void onAction("reattempt", order.id, order.version)}
                              type="button"
                            >
                              {busyId === order.id ? "Updating…" : "Request reattempt"}
                            </button>
                          ) : order.state === "CONFIRMED" && role === "merchant" ? (
                            <button
                              className="btn btn-primary btn-sm"
                              disabled={busyId === order.id}
                              onClick={() => void onAction("approve", order.id, order.version)}
                              type="button"
                            >
                              {busyId === order.id ? "Approving…" : "Approve"}
                            </button>
                          ) : (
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
                              Review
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
                                {order.address?.line1 ?? "Address captured at checkout"}
                                <span>
                                  {[order.address?.city, order.address?.district]
                                    .filter(Boolean)
                                    .join(", ")}
                                </span>
                                {order.address?.postalCode && (
                                  <span>Postal {order.address.postalCode}</span>
                                )}
                                <span>
                                  {order.buyer} · {order.phone}
                                </span>
                              </p>
                            </div>
                            <div>
                              <p className="detail-label">Parcel</p>
                              <p className="detail-value">
                                {order.courier ?? "Awaiting courier assignment"}
                                <span>{order.waybill ?? "No waybill yet"}</span>
                                <span>Last updated {order.updated}</span>
                              </p>
                            </div>
                            <div>
                              <p className="detail-label">Lines</p>
                              <p className="detail-value">
                                {order.items && order.items.length > 0 ? (
                                  order.items.map((line, index) => (
                                    <span key={`${order.id}-line-${index}`}>
                                      {line.itemName} × {line.quantity} ·{" "}
                                      {money((line.lineTotalMinor ?? line.unitPriceMinor * line.quantity) / 100)}
                                    </span>
                                  ))
                                ) : (
                                  <span>{order.item}</span>
                                )}
                                <span>Record version v{order.version ?? 1}</span>
                              </p>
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
          <span>Currency LKR · addresses captured at confirmation</span>
          <span>{filtered.length} rows</span>
        </div>
      </section>
    </>
  );
}