"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Flag, ShieldCheck, ShoppingBag, Star } from "lucide-react";
import { type DemoUser, type Order } from "@/lib/demo";
import { availableOrderActions, type ActionRule, type ActorRole } from "@/lib/fulfillment";
import { formatDateTime, money, orderStateLabel, orderTone } from "@/lib/format";
import { OrderActionDialog, type ActionSubmitDetails } from "./OrderActionDialog";
import { OrderEvents } from "./OrderEvents";
import { PageHeading } from "./PageHeading";

const toneClass: Record<ActionRule["tone"], string> = {
  primary: "btn-primary",
  secondary: "btn-secondary",
  ghost: "btn-ghost",
  danger: "btn-danger"
};

type BuyerActionProps = {
  orders: Order[];
  onAction: (
    action: string,
    id: string,
    version?: number,
    details?: ActionSubmitDetails
  ) => Promise<boolean | void>;
  busyId?: string | null;
  onReportIssue?: (orderId: string) => void;
  onWriteReview?: (orderId: string) => void;
  focusOrderRef?: string | null;
  onFocusConsumed?: () => void;
};

function useFocusOrder(focusOrderRef?: string | null, onFocusConsumed?: () => void) {
  useEffect(() => {
    if (!focusOrderRef) return;
    const target = document.getElementById(`buyer-order-${focusOrderRef}`);
    target?.scrollIntoView({ block: "start", behavior: "smooth" });
    onFocusConsumed?.();
  }, [focusOrderRef, onFocusConsumed]);
}

function BuyerOrderCards({
  orders,
  onAction,
  busyId,
  onReportIssue,
  onWriteReview,
  showHistory
}: BuyerActionProps & { showHistory: boolean }) {
  const [dialog, setDialog] = useState<{ order: Order; action: string } | null>(null);
  const buyerRole: ActorRole = "buyer";

  const confirmDialog = async (details: ActionSubmitDetails) => {
    if (!dialog) return;
    const ok = await onAction(dialog.action, dialog.order.id, dialog.order.version, details);
    if (ok !== false) setDialog(null);
  };

  return (
    <>
      <div className="buyer-order-list">
        {orders.map((order) => {
          const actions = availableOrderActions(buyerRole, order.state);
          return (
            <article
              className="buyer-order"
              key={order.id}
              id={`buyer-order-${order.id}`}
              data-order={order.id}
              data-state={order.state}
            >
              <div className="buyer-order-head">
                <div>
                  <span className="cell-main">{order.id}</span>
                  <span className="cell-sub">
                    {order.item} · last updated {order.updated}
                  </span>
                </div>
                <div className="row-actions">
                  <span className={`pill ${orderTone(order.state)}`}>
                    {orderStateLabel(order.state)}
                  </span>
                  <span className="cell-main">{money(order.total)}</span>
                </div>
              </div>

              <div className="buyer-order-facts">
                <div>
                  <p className="detail-label">Delivery address</p>
                  <p className="detail-value">
                    {order.buyer}
                    <span>{order.phone}</span>
                    <span>{order.address?.line1 ?? "No street line recorded"}</span>
                    {order.address?.line2 && <span>{order.address.line2}</span>}
                    {order.address?.landmark && (
                      <span>Landmark: {order.address.landmark}</span>
                    )}
                    <span>
                      {[order.address?.city, order.address?.district].filter(Boolean).join(", ") ||
                        "No city recorded"}
                      {order.address?.postalCode ? ` · ${order.address.postalCode}` : ""}
                    </span>
                  </p>
                </div>
                <div>
                  <p className="detail-label">Parcel</p>
                  <p className="detail-value">
                    {order.courier ?? "Not dispatched yet"}
                    <span>{order.waybill ?? "No waybill yet"}</span>
                    <span>Dispatched {formatDateTime(order.dispatchedAt)}</span>
                    <span>Delivery attempts: {order.attemptCount ?? 0}</span>
                    {order.deliveredAt && (
                      <span>Delivered {formatDateTime(order.deliveredAt)}</span>
                    )}
                    {order.cancellationReason && (
                      <span>Cancellation: {order.cancellationReason}</span>
                    )}
                    {order.rejectionReason && <span>Rejection: {order.rejectionReason}</span>}
                  </p>
                </div>
                <div>
                  <p className="detail-label">Items · frozen at confirmation</p>
                  <p className="detail-value">
                    {order.items && order.items.length > 0 ? (
                      order.items.map((line, index) => (
                        <span key={`${order.id}-line-${index}`}>
                          {line.itemName} × {line.quantity} ·{" "}
                          {money((line.lineTotalMinor ?? line.unitPriceMinor * line.quantity) / 100)}
                          {line.sku ? ` · ${line.sku}` : ""}
                        </span>
                      ))
                    ) : (
                      <span>{order.item}</span>
                    )}
                    <span>Total paid on delivery {money(order.total)}</span>
                    <span>
                      Payment {order.paymentState?.toLowerCase().replace(/_/g, " ") ?? "pending"}
                    </span>
                  </p>
                </div>
              </div>

              {showHistory ? (
                <div className="order-events">
                  <p className="detail-label">Delivery progress</p>
                  <OrderEvents
                    events={order.events}
                    emptyLabel="The store has not recorded a fulfilment event yet."
                  />
                </div>
              ) : (
                <details className="order-events">
                  <summary className="detail-label">Delivery progress</summary>
                  <OrderEvents
                    events={order.events}
                    emptyLabel="The store has not recorded a fulfilment event yet."
                  />
                </details>
              )}

              <div className="timeline-actions">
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
                {onReportIssue && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => onReportIssue(order.id)}
                    type="button"
                  >
                    <Flag aria-hidden="true" />
                    Report a problem
                  </button>
                )}
                {order.state === "DELIVERED" && onWriteReview && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => onWriteReview(order.id)}
                    type="button"
                  >
                    <Star aria-hidden="true" />
                    Review the seller
                  </button>
                )}
              </div>
            </article>
          );
        })}
        {orders.length === 0 && (
          <div className="empty">No orders are linked to this account yet.</div>
        )}
      </div>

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

export function BuyerView(props: BuyerActionProps & { user: DemoUser }) {
  const { user, orders, focusOrderRef, onFocusConsumed } = props;
  useFocusOrder(focusOrderRef, onFocusConsumed);
  const committed = orders.reduce((sum, order) => sum + order.total, 0);
  const active = orders.filter(
    (order) =>
      !["DELIVERED", "RETURNED", "CANCELLED", "REJECTED"].includes(order.state)
  ).length;

  return (
    <>
      <PageHeading
        eyebrow="Buyer account"
        title="Your orders"
        description="Everything here is bound to your verified phone number by the server. A saved profile can never change the address or price captured on an order you already confirmed."
        meta={[
          { label: "Orders", value: String(orders.length) },
          { label: "In progress", value: String(active) },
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
              <p className="panel-sub">
                What you confirmed, where the parcel is, and the actions you can take now
              </p>
            </div>
            <span className="pill ok">Session verified</span>
          </div>
          <BuyerOrderCards {...props} showHistory={false} />
        </section>

        <div className="overview-stack">
          <section className="panel" aria-labelledby="buyer-rights-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="buyer-rights-title">
                  Your protections
                </h2>
                <p className="panel-sub">Applied on every request</p>
              </div>
              <ShieldCheck size={15} color="var(--ok)" aria-hidden="true" />
            </div>
            <div className="panel-body integrity">
              <div className="integrity-row">
                <span>Signed in as</span>
                <strong>{user.name}</strong>
              </div>
              <div className="integrity-row">
                <span>You can see</span>
                <strong>Your own orders only</strong>
              </div>
              <div className="integrity-row">
                <span>Prices</span>
                <span className="pill neutral">Locked at confirmation</span>
              </div>
              <div className="integrity-row">
                <span>Address</span>
                <span className="pill neutral">Snapshot, never rewritten</span>
              </div>
              <div className="notice info" style={{ marginTop: 14 }}>
                <ShieldCheck />
                <span>
                  Cancellations, redelivery and returns are only offered while the order is in an
                  eligible state. The server rejects anything else.
                </span>
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="buyer-help-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="buyer-help-title">
                  When something goes wrong
                </h2>
                <p className="panel-sub">Two-way complaints with evidence</p>
              </div>
            </div>
            <div className="panel-body">
              <ol className="policy-list">
                <li>
                  <span>01</span>
                  <p>Report a problem from the order and attach evidence if you have it.</p>
                </li>
                <li>
                  <span>02</span>
                  <p>The store can respond in the same thread; an administrator can review it.</p>
                </li>
                <li>
                  <span>03</span>
                  <p>Once the parcel is delivered you can leave verified feedback.</p>
                </li>
              </ol>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

export function BuyerOrders(props: BuyerActionProps) {
  const { orders, focusOrderRef, onFocusConsumed } = props;
  useFocusOrder(focusOrderRef, onFocusConsumed);

  return (
    <>
      <PageHeading
        eyebrow="Buyer account"
        title="Order history"
        description="A permanent record of what was confirmed, what the store recorded, and every action taken on the parcel."
        meta={[{ label: "Orders", value: String(orders.length) }]}
      />
      <section className="panel" aria-label="Order history">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">All orders</h2>
            <p className="panel-sub">Newest first · courier updates are recorded manually by the store</p>
          </div>
        </div>
        <BuyerOrderCards {...props} showHistory />
      </section>
    </>
  );
}
