"use client";

import Link from "next/link";
import { Settings, ShoppingBag } from "lucide-react";
import { currency, statusClass, type Order } from "@/lib/demo";
import { PageHeading } from "./PageHeading";

export function BuyerView({
  orders,
  onAction,
  busyId
}: {
  orders: Order[];
  onAction: (action: string, id: string, version?: number) => Promise<void>;
  busyId?: string | null;
}) {
  return (
    <>
      <PageHeading
        eyebrow="Buyer account"
        title="Your COD commitments"
        description="Orders are scoped on the server to your authenticated buyer session."
      >
        <Link className="btn btn-primary" href="/buy/demo">
          <ShoppingBag />
          Open Kavindu Stores checkout
        </Link>
      </PageHeading>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Recent orders</h3>
              <p>Saved addresses never rewrite confirmed snapshots</p>
            </div>
            <span className="badge green">Session verified</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Item</th>
                  <th>Total</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <span className="order-number">{order.id}</span>
                      <div className="muted">{order.updated}</div>
                    </td>
                    <td>{order.item}</td>
                    <td className="nowrap">{currency(order.total)}</td>
                    <td>
                      <span className={`badge ${statusClass(order.state)}`}>
                        {order.state.replaceAll("_", " ")}
                      </span>
                      {order.state === "ATTEMPT_FAILED" && (
                        <div>
                          <button
                            className="btn btn-secondary"
                            style={{ marginTop: 7 }}
                            disabled={busyId === order.id}
                            onClick={() => void onAction("reattempt", order.id, order.version)}
                            type="button"
                          >
                            {busyId === order.id ? "Requesting..." : "Request reattempt"}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3>Saved address</h3>
              <p>Used only when you choose it at checkout</p>
            </div>
            <Settings size={17} color="#8490a6" />
          </div>
          <div className="card-body">
            <div className="stat-line">
              <span>Home · default</span>
              <strong>Colombo 05</strong>
            </div>
            <p className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
              No saved-address change can modify the address captured on an existing order.
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

export function BuyerOrders({ orders }: { orders: Order[] }) {
  return (
    <>
      <PageHeading
        eyebrow="Buyer account"
        title="Order timeline"
        description="A clear record of what was confirmed, reported and independently verified."
      />
      <div className="card">
        <div className="card-body">
          {orders.length === 0 ? (
            <div className="empty">
              <p>No orders found for this buyer account yet.</p>
            </div>
          ) : (
            orders.map((order) => (
              <div className="timeline-item" key={order.id}>
                <span className="timeline-dot" />
                <div>
                  <h4>
                    {order.id} · {order.state.replaceAll("_", " ")}
                  </h4>
                  <p>
                    {order.item} · {currency(order.total)} ·{" "}
                    {order.courier ?? "Awaiting dispatch"}
                  </p>
                  <time>{order.updated}</time>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}
