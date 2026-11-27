"use client";

import { AlertCircle, ArrowUpRight, ChevronRight, ShieldCheck } from "lucide-react";
import type { Complaint, Order, OrderState, Payout, PayoutSummary, Role } from "@/lib/demo";
import {
  caseStateLabel,
  complaintCategoryLabel,
  money,
  orderStateLabel,
  orderTone,
  payoutStatusLabel,
  percent,
  plural,
  responsibilityLabel
} from "@/lib/format";
import { buildAttentionQueue, computeDeliveryMetrics } from "@/lib/metrics";
import { Metric } from "./Metric";
import { PageHeading, type View } from "./PageHeading";

type Group = {
  key: string;
  label: string;
  states: OrderState[];
  color: string;
};

const pipelineGroups: Group[] = [
  { key: "delivered", label: "Delivered", states: ["DELIVERED"], color: "var(--chart-1)" },
  {
    key: "progress",
    label: "In progress",
    states: ["CONFIRMED", "APPROVED", "DISPATCHED"],
    color: "var(--chart-2)"
  },
  { key: "recovery", label: "Attempt failed", states: ["ATTEMPT_FAILED"], color: "var(--chart-3)" },
  { key: "returned", label: "Returned", states: ["RETURNED"], color: "var(--chart-5)" }
];

export function Overview({
  role,
  orders,
  complaints,
  payouts,
  summary,
  onNavigate
}: {
  role: Role;
  orders: Order[];
  complaints: Complaint[];
  payouts: Payout[];
  summary: PayoutSummary;
  onNavigate: (view: View) => void;
}) {
  const totalOrders = orders.length;
  const totalValue = orders.reduce((sum, item) => sum + item.total, 0);

  // Completion counts every order in scope; success counts only settled ones.
  const delivery = computeDeliveryMetrics(orders);

  const attention = buildAttentionQueue({ role, complaints, payouts });

  // Only a human resolution may count against anyone. Open, appealed and
  // withdrawn threads are listed but explicitly excluded from trust figures.
  const resolvedComplaints = complaints.filter((item) => item.state === "RESOLVED");
  const excludedComplaints = complaints.filter(
    (item) => item.state === "OPEN" || item.state === "IN_REVIEW" || item.state === "APPEALED"
  );

  const isFinance = role === "finance";

  const heading =
    role === "finance"
      ? {
        eyebrow: "COD control",
        title: "Reconciliation overview",
        description:
          "Expected remittance, reported payouts and courier deductions, kept separate until a documented allocation is posted.",
        action: "Open workbench",
        target: "finance" as View
      }
      : role === "admin"
        ? {
          eyebrow: "Human review",
          title: "Complaint review overview",
          description:
            "Two-way evidence, counter-evidence and versioned human decisions across the assigned review queue.",
          action: "Review complaints",
          target: "complaints" as View
        }
        : {
          eyebrow: "Store workspace",
          title: "Order operations",
          description:
            "Live order value, delivery performance and cash awaiting reconciliation for this store.",
          action: "Open order queue",
          target: "orders" as View
        };

  const groups = pipelineGroups.map((group) => {
    const rows = orders.filter((order) => group.states.includes(order.state));
    return {
      ...group,
      count: rows.length,
      value: rows.reduce((sum, order) => sum + order.total, 0)
    };
  });


  return (
    <>
      <PageHeading
        eyebrow={heading.eyebrow}
        title={heading.title}
        description={heading.description}
        meta={[
          { label: "Store", value: "Kavindu Stores" },
          { label: "Order value", value: money(totalValue) },
          { label: "Currency", value: orders[0]?.currency ?? "LKR" }
        ]}
      >
        <button
          className="btn btn-primary"
          onClick={() => onNavigate(heading.target)}
          type="button"
        >
          {heading.action}
          <ArrowUpRight />
        </button>
      </PageHeading>

      <div className="figures">
        {isFinance ? (
          <>
            <Metric
              label="Matched"
              value={money(summary.matchedNet)}
              note={`${summary.matchedCount} ${plural(summary.matchedCount, "line")} at exact match`}
              tone="accent"
            />
            <Metric
              label="Needs review"
              value={money(summary.netPaid - summary.matchedNet)}
              note={`${summary.exceptionCount} short, overpaid, duplicate or unmatched`}
            />
            <Metric
              label="Expected net"
              value={money(summary.expected)}
              note={`Across ${summary.rowCount} imported ${plural(summary.rowCount, "row")}`}
            />
            <Metric
              label="Courier deductions"
              value={money(summary.deductions)}
              note="Total reported deductions"
            />
          </>
        ) : (
          <>
            <Metric
              label="Delivery completion"
              value={delivery.completionRate === null ? "—" : percent(delivery.completionRate)}
              note={`${delivery.delivered} delivered of ${delivery.total} orders`}
              tone="accent"
            />
            <Metric
              label="Delivered-order success"
              value={delivery.successRate === null ? "—" : percent(delivery.successRate)}
              note={`${delivery.delivered} of ${delivery.settled} settled · ${delivery.returned} returned`}
            />
            <Metric
              label="COD to reconcile"
              value={money(summary.netPaid - summary.matchedNet)}
              note={`${summary.exceptionCount} ${plural(summary.exceptionCount, "payout row")} pending`}
            />
            <Metric
              label="Needs attention"
              value={String(attention.length)}
              note={
                role === "admin"
                  ? "Complaints awaiting human review"
                  : "Complaints and payouts awaiting action"
              }
            />
          </>
        )}
      </div>

      <div className="overview-grid">
        <div className="overview-stack">
          {!isFinance && (
            <section className="panel" aria-labelledby="pipeline-title">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title" id="pipeline-title">
                    Order pipeline
                  </h2>
                  <p className="panel-sub">
                    Distribution of {totalOrders} persisted {plural(totalOrders, "order")} by state
                  </p>
                </div>
                <span className="pill neutral plain">{money(totalValue)}</span>
              </div>
              <div className="pipeline">
                {totalOrders === 0 ? (
                  <p className="muted" style={{ fontSize: 12 }}>
                    No orders in scope yet.
                  </p>
                ) : (
                  <>
                    <div
                      className="pipeline-bar"
                      role="img"
                      aria-label={`Order pipeline: ${groups
                        .filter((group) => group.count > 0)
                        .map((group) => `${group.label} ${group.count}`)
                        .join(", ")}`}
                    >
                      {groups
                        .filter((group) => group.count > 0)
                        .map((group) => (
                          <span
                            key={group.key}
                            className="pipeline-seg"
                            style={{
                              width: `${(group.count / totalOrders) * 100}%`,
                              background: group.color
                            }}
                          />
                        ))}
                    </div>
                    <div className="legend">
                      {groups.map((group) => (
                        <div className="legend-row" key={group.key}>
                          <span
                            className="legend-swatch"
                            style={{ background: group.color }}
                            aria-hidden="true"
                          />
                          <span className="legend-name">{group.label}</span>
                          <span className="legend-count">{group.count}</span>
                          <span className="legend-value">{money(group.value)}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </section>
          )}

          <section className="panel" aria-labelledby="recent-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="recent-title">
                  Recent order activity
                </h2>
                <p className="panel-sub">Immutable order snapshots and current parcel projections</p>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => onNavigate("orders")} type="button">
                View all
                <ChevronRight />
              </button>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Order</th>
                    <th scope="col">Buyer</th>
                    <th scope="col" className="num">
                      Amount
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.slice(0, 5).map((order) => (
                    <tr key={order.id}>
                      <td>
                        <span className="cell-main">{order.id}</span>
                        <span className="cell-sub">{order.item}</span>
                      </td>
                      <td>
                        <span className="cell-main" style={{ fontVariantNumeric: "normal" }}>
                          {order.buyer}
                        </span>
                        <span className="cell-sub">{order.phone}</span>
                      </td>
                      <td className="num nowrap">{money(order.total)}</td>
                      <td>
                        <span className={`pill ${orderTone(order.state)}`}>
                          {orderStateLabel(order.state)}
                        </span>
                      </td>
                      <td className="muted nowrap">{order.updated}</td>
                    </tr>
                  ))}
                  {orders.length === 0 && (
                    <tr>
                      <td colSpan={5}>
                        <div className="empty">No orders have been recorded for this store yet.</div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div className="overview-stack">
          <section className="panel" aria-labelledby="attention-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="attention-title">
                  Needs attention
                </h2>
                <p className="panel-sub">Open complaints and payout exceptions in one queue</p>
              </div>
              <span className={`pill ${attention.length > 0 ? "warn" : "ok"}`}>
                {attention.length} open
              </span>
            </div>
            {attention.length === 0 ? (
              <div className="empty">No open complaints or payout rows need attention.</div>
            ) : (
              <div className="queue">
                {attention.slice(0, 6).map((item) => {
                  const title =
                    item.kind === "complaint"
                      ? item.title
                      : `${payoutStatusLabel(item.status)} payout`;
                  const meta =
                    item.kind === "complaint"
                      ? `${item.id} · ${item.buyer} · ${caseStateLabel(item.state)}`
                      : `Waybill ${item.waybill} · ${money(item.net)} to review`;
                  return (
                    <button
                      className="queue-item"
                      key={`${item.kind}-${item.id}`}
                      onClick={() => onNavigate(item.view)}
                      type="button"
                    >
                      <span className="queue-copy">
                        <span className="queue-title">{title}</span>
                        <span className="queue-meta">{meta}</span>
                      </span>
                      <ChevronRight aria-hidden="true" />
                    </button>
                  );
                })}
                {attention.length > 6 && (
                  <button
                    className="queue-item queue-more"
                    onClick={() => onNavigate(role === "finance" ? "finance" : "complaints")}
                    type="button"
                  >
                    <span className="queue-copy">
                      <span className="queue-title">View all {attention.length} items</span>
                      <span className="queue-meta">Open the full queue</span>
                    </span>
                    <ChevronRight aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="trust-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="trust-title">
                  Evidence-labelled trust
                </h2>
                <p className="panel-sub">Computed from verified records only</p>
              </div>
              <ShieldCheck size={15} color="var(--accent)" aria-hidden="true" />
            </div>
            <div className="panel-body">
              <dl>
                <div className="stat-line">
                  <dt>Completed deliveries</dt>
                  <dd>{delivery.delivered}</dd>
                </div>
                <div className="stat-line">
                  <dt>Human-resolved complaints</dt>
                  <dd>{resolvedComplaints.length}</dd>
                </div>
                <div className="stat-line">
                  <dt>Excluded until resolved</dt>
                  <dd>{excludedComplaints.length}</dd>
                </div>
              </dl>
              <div className="notice info" style={{ marginTop: 14 }}>
                <AlertCircle />
                <span>
                  Only verified deliveries and human-resolved complaints inform reliability. Open,
                  appealed or withdrawn threads never count against anyone.
                </span>
              </div>
            </div>
          </section>

          {role === "admin" && (
            <div className="notice">
              <ShieldCheck />
              <span>
                <strong>Suggestion — not evidence.</strong> AI triage classifies the report and flags
                missing information, but it never assigns blame, imposes a penalty or closes a
                thread.
              </span>
            </div>
          )}

          {!isFinance && resolvedComplaints.length > 0 && (
            <section className="panel" aria-labelledby="cases-summary-title">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title" id="cases-summary-title">
                    Resolution attribution
                  </h2>
                  <p className="panel-sub">Recorded by a human reviewer only</p>
                </div>
              </div>
              <div className="panel-body">
                {resolvedComplaints.slice(0, 3).map((item) => (
                  <div className="stat-line" key={item.id}>
                    <dt>
                      {item.subject}
                      <span className="cell-sub">
                        {item.orderId} ·{" "}
                        {item.complaintCategory
                          ? complaintCategoryLabel(item.complaintCategory)
                          : "Unclassified"}
                      </span>
                    </dt>
                    <dd>
                      {item.responsibility ? (
                        <span className="pill accent">
                          {responsibilityLabel(item.responsibility)}
                        </span>
                      ) : (
                        <span className="pill neutral">No responsibility</span>
                      )}
                    </dd>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}