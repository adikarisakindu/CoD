"use client";

import Link from "next/link";
import { ArrowUpRight, Flag, MapPin, ShieldCheck, ShoppingBag, Star } from "lucide-react";
import type { DemoUser, Order } from "@/lib/demo";
import { money, orderStateLabel, orderTone } from "@/lib/format";
import { PageHeading } from "./PageHeading";

export function BuyerView({
  user,
  orders,
  onAction,
  busyId,
  onReportIssue,
  onWriteReview
}: {
  user: DemoUser;
  orders: Order[];
  onAction: (action: string, id: string, version?: number) => Promise<void>;
  busyId?: string | null;
  onReportIssue?: (orderId: string) => void;
  onWriteReview?: (orderId: string) => void;
}) {
  const committed = orders.reduce((sum, order) => sum + order.total, 0);

  return (
    <>
      <PageHeading
        eyebrow="Buyer account"
        title="Your orders"
        description="Orders here are linked to your account by the server. Changing a saved address never changes an order you already confirmed."
        meta={[
          { label: "Orders", value: String(orders.length) },
          { label: "Total value", value: money(committed) }
        ]}
      >
        <Link className="btn btn-primary" href="/buy/demo">
          <ShoppingBag />
          Open storefront
          <ArrowUpRight />
        </Link>
      </PageHeading>

      <div className="account-grid">
        <section className="panel" aria-labelledby="buyer-orders-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="buyer-orders-title">
                Recent orders
              </h2>
              <p className="panel-sub">What you confirmed and where it is now</p>
            </div>
            <span className="pill ok">Session verified</span>
          </div>
          <div className="table-wrap">
            <table className="data account-orders">
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Item</th>
                  <th scope="col" className="num">
                    Total
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <span className="cell-main">{order.id}</span>
                      <span className="cell-sub">{order.updated}</span>
                    </td>
                    <td>{order.item}</td>
                    <td className="num nowrap">{money(order.total)}</td>
                    <td>
                      <span className={`pill ${orderTone(order.state)}`}>
                        {orderStateLabel(order.state)}
                      </span>
                      {order.courier && <span className="cell-sub">{order.courier}</span>}
                    </td>
                    <td>
                      <div className="row-actions">
                        {order.state === "ATTEMPT_FAILED" ? (
                          <button
                            className="btn btn-secondary btn-sm"
                            disabled={busyId === order.id}
                            onClick={() => void onAction("reattempt", order.id, order.version)}
                            type="button"
                          >
                            {busyId === order.id ? "Requesting…" : "Request reattempt"}
                          </button>
                        ) : (
                          <span className="cell-sub subtle">v{order.version ?? 1}</span>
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
                ))}
                {orders.length === 0 && (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty">No orders are linked to this account yet.</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <div className="overview-stack">
          <section className="panel" aria-labelledby="address-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="address-title">
                  Saved address
                </h2>
                <p className="panel-sub">Used only when you choose it at checkout</p>
              </div>
              <MapPin size={15} color="var(--ink-2)" aria-hidden="true" />
            </div>
            <div className="panel-body">
              <div className="address-block">
                <strong>Home · default</strong>
                <span>Colombo 05</span>
                <span>Western Province</span>
              </div>
              <div className="notice info" style={{ marginTop: 14 }}>
                <ShieldCheck />
                <span>
                  No saved-address change can modify the address captured on an existing order.
                </span>
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="session-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="session-title">
                  Account & security
                </h2>
                <p className="panel-sub">Checked on every request</p>
              </div>
            </div>
            <div className="panel-body integrity">
              <div className="integrity-row">
                <span>Signed in as</span>
                <strong>{user.name}</strong>
              </div>
              <div className="integrity-row">
                <span>You can see</span>
                <strong>Your own orders</strong>
              </div>
              <div className="integrity-row">
                <span>Session</span>
                <span className="pill ok">Protected cookie</span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

export function BuyerOrders({
  orders,
  onReportIssue,
  onWriteReview
}: {
  orders: Order[];
  onReportIssue?: (orderId: string) => void;
  onWriteReview?: (orderId: string) => void;
}) {
  return (
    <>
      <PageHeading
        eyebrow="Buyer account"
        title="Order timeline"
        description="A plain record of what was confirmed, what was reported and what was verified."
        meta={[{ label: "Orders", value: String(orders.length) }]}
      />

      <section className="panel" aria-label="Order timeline">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Order history</h2>
            <p className="panel-sub">Newest first · confirmed details are preserved</p>
          </div>
        </div>
        {orders.length === 0 ? (
          <div className="empty">No orders found for this buyer account yet.</div>
        ) : (
          <div className="timeline-list">
            {orders.map((order) => (
              <div className="timeline-entry" key={order.id}>
                <span className="timeline-marker" aria-hidden="true" />
                <div>
                  <div className="timeline-head">
                    <span className="cell-main">{order.id}</span>
                    <span className={`pill ${orderTone(order.state)}`}>
                      {orderStateLabel(order.state)}
                    </span>
                  </div>
                  <p className="timeline-meta">
                    {order.item} · {money(order.total)} · {order.courier ?? "Awaiting dispatch"}
                  </p>
                  <p className="cell-sub">
                    Last updated {order.updated} · record v{order.version ?? 1}
                  </p>
                  {(onReportIssue || (order.state === "DELIVERED" && onWriteReview)) && (
                    <div className="timeline-actions">
                      {onReportIssue && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => onReportIssue(order.id)}
                          type="button"
                        >
                          <Flag aria-hidden="true" />
                          Report an issue
                        </button>
                      )}
                      {order.state === "DELIVERED" && onWriteReview && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => onWriteReview(order.id)}
                          type="button"
                        >
                          <Star aria-hidden="true" />
                          Write a review
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}