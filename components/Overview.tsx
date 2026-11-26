"use client";

import {
  AlertCircle,
  BriefcaseBusiness,
  ChevronRight,
  CircleDollarSign,
  ShieldCheck,
  ShoppingBag,
  Truck
} from "lucide-react";
import { currency, statusClass, type Case, type Order, type Payout, type Role } from "@/lib/demo";
import { Metric } from "./Metric";
import { PageHeading, type View } from "./PageHeading";

export function Overview({
  role,
  orders,
  cases,
  payouts,
  onNavigate
}: {
  role: Role;
  orders: Order[];
  cases: Case[];
  payouts: Payout[];
  onNavigate: (view: View) => void;
}) {
  const totalOrders = orders.length;
  const deliveredCount = orders.filter((item) => item.state === "DELIVERED").length;
  const inTransitCount = orders.filter((item) =>
    ["CONFIRMED", "APPROVED", "DISPATCHED"].includes(item.state)
  ).length;
  const recoveryCount = orders.filter((item) => item.state === "ATTEMPT_FAILED").length;
  const returnedCount = orders.filter((item) => item.state === "RETURNED").length;

  const deliveryRate =
    totalOrders > 0 ? ((deliveredCount / totalOrders) * 100).toFixed(1) : "0.0";

  const pendingPayouts = payouts.filter((item) => item.status !== "MATCHED");
  const codToReconcile = pendingPayouts.reduce((sum, item) => sum + item.net, 0);
  const openCases = cases.filter((item) => item.state !== "RESOLVED");
  const attention =
    role === "finance"
      ? pendingPayouts.length
      : role === "admin"
      ? openCases.length
      : openCases.length + pendingPayouts.length;

  const title =
    role === "finance"
      ? "Reconciliation at a glance"
      : role === "admin"
      ? "Keep every decision explainable"
      : "Good morning, Kavindu";

  const pct = (count: number) => `${Math.round((count / Math.max(1, totalOrders)) * 100)}%`;

  return (
    <>
      <PageHeading
        eyebrow="Store workspace"
        title={title}
        description={
          role === "admin"
            ? "Review evidence, not assumptions. AI suggestions remain separate from human decisions."
            : "A live view of orders, delivery exceptions and COD cashflow from PostgreSQL."
        }
      >
        <button
          className="btn btn-primary"
          onClick={() =>
            onNavigate(role === "finance" ? "finance" : role === "admin" ? "admin" : "orders")
          }
          type="button"
        >
          <BriefcaseBusiness />
          {role === "finance"
            ? "Open workbench"
            : role === "admin"
            ? "Review cases"
            : "View order queue"}
        </button>
      </PageHeading>

      <div className="metric-grid">
        <Metric
          icon={ShoppingBag}
          label="Orders in scope"
          value={String(totalOrders)}
          note={`${inTransitCount} active · ${deliveredCount} delivered`}
        />
        <Metric
          icon={Truck}
          label="Delivery rate"
          value={`${deliveryRate}%`}
          note={`${deliveredCount} of ${totalOrders} orders delivered`}
          tone="green"
        />
        <Metric
          icon={CircleDollarSign}
          label="COD to reconcile"
          value={currency(codToReconcile)}
          note={`${pendingPayouts.length} payout row${pendingPayouts.length === 1 ? "" : "s"} need review`}
          tone="amber"
        />
        <Metric
          icon={AlertCircle}
          label="Open attention"
          value={String(attention)}
          note={
            role === "finance"
              ? "Payout rows requiring disposition"
              : role === "admin"
              ? "Cases awaiting review"
              : "Across delivery and finance"
          }
        />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Order health</h3>
              <p>Live distribution of this store&apos;s persisted orders</p>
            </div>
            <button
              className="btn btn-secondary"
              onClick={() => onNavigate("orders")}
              type="button"
            >
              All orders <ChevronRight />
            </button>
          </div>
          <div className="card-body">
            <div className="bar-row">
              <label>Delivered</label>
              <div className="progress">
                <span style={{ width: pct(deliveredCount) }} />
              </div>
              <strong>{deliveredCount}</strong>
            </div>
            <div className="bar-row">
              <label>In progress</label>
              <div className="progress">
                <span style={{ width: pct(inTransitCount), background: "#6d83ed" }} />
              </div>
              <strong>{inTransitCount}</strong>
            </div>
            <div className="bar-row">
              <label>Recovery</label>
              <div className="progress">
                <span style={{ width: pct(recoveryCount), background: "#e5aa3c" }} />
              </div>
              <strong>{recoveryCount}</strong>
            </div>
            <div className="bar-row">
              <label>Returned</label>
              <div className="progress">
                <span style={{ width: pct(returnedCount), background: "#e07880" }} />
              </div>
              <strong>{returnedCount}</strong>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3>Needs attention</h3>
              <p>Prioritized by open queue state, not blame</p>
            </div>
            <span className="badge amber">{attention} open</span>
          </div>
          <div className="card-body">
            {attention === 0 ? (
              <div className="empty">
                <p>No open recovery cases or unmatched payout rows.</p>
              </div>
            ) : (
              <div className="timeline">
                {role !== "finance" &&
                  openCases.slice(0, 2).map((item) => (
                    <div className="timeline-item" key={item.id}>
                      <span className="timeline-dot" />
                      <div>
                        <h4>
                          {item.subject} · {item.id}
                        </h4>
                        <p>
                          {item.orderId} ({item.buyer}) — {item.state.replaceAll("_", " ")}.
                        </p>
                        <time>Category: {item.category.replaceAll("_", " ")}</time>
                      </div>
                    </div>
                  ))}
                {role !== "admin" &&
                  pendingPayouts.slice(0, 2).map((row) => (
                    <div className="timeline-item" key={row.id}>
                      <span className="timeline-dot" />
                      <div>
                        <h4>
                          {row.status} payout · {row.id}
                        </h4>
                        <p>
                          Waybill {row.waybill} ({currency(row.net)}) requires reconciliation review.
                        </p>
                        <time>Statement: {row.payoutRef}</time>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ marginTop: 20 }}>
        <RecentOrders orders={orders} onNavigate={onNavigate} />
        <TrustSnapshot deliveredCount={deliveredCount} cases={cases} />
      </div>

      {role === "admin" && (
        <div className="notice" style={{ marginTop: 20 }}>
          <ShieldCheck />
          Human decisions are versioned and stored with reviewer notes. The classifier can group a case, but it never writes attribution or changes a ledger.
        </div>
      )}
    </>
  );
}

function RecentOrders({
  orders,
  onNavigate
}: {
  orders: Order[];
  onNavigate: (view: View) => void;
}) {
  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3>Recent order activity</h3>
          <p>Immutable order snapshots and current parcel projections</p>
        </div>
        <button className="btn btn-secondary" onClick={() => onNavigate("orders")} type="button">
          View all
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Buyer</th>
              <th>Amount</th>
              <th>State</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {orders.slice(0, 5).map((order) => (
              <tr key={order.id}>
                <td>
                  <span className="order-number">{order.id}</span>
                  <div className="muted">{order.item}</div>
                </td>
                <td>
                  {order.buyer}
                  <div className="muted">{order.phone}</div>
                </td>
                <td className="nowrap">{currency(order.total)}</td>
                <td>
                  <span className={`badge ${statusClass(order.state)}`}>
                    {order.state.replaceAll("_", " ")}
                  </span>
                </td>
                <td className="muted">{order.updated}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TrustSnapshot({
  deliveredCount,
  cases
}: {
  deliveredCount: number;
  cases: Case[];
}) {
  const attributed = cases.filter((item) => item.category !== "UNKNOWN").length;
  const unresolved = cases.filter((item) => item.category === "UNKNOWN").length;

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3>Evidence-labelled trust</h3>
          <p>Store-scoped, never a global score</p>
        </div>
        <ShieldCheck color="#3559e8" />
      </div>
      <div className="card-body">
        <div className="stat-line">
          <span>Completed deliveries</span>
          <strong>{deliveredCount}</strong>
        </div>
        <div className="stat-line">
          <span>Attributed incidents</span>
          <strong>{attributed}</strong>
        </div>
        <div className="stat-line">
          <span>Pending / unresolved</span>
          <strong>{unresolved}</strong>
        </div>
        <div className="notice" style={{ marginTop: 16 }}>
          <AlertCircle />
          Summaries are shown only after eligible historical orders and exclude unverified remarks.
        </div>
      </div>
    </div>
  );
}
