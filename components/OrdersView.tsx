"use client";

import { useState } from "react";
import { Link2, Search } from "lucide-react";
import { currency, statusClass, type Order, type Role } from "@/lib/demo";
import { PageHeading, type View } from "./PageHeading";

export function OrdersView({
  role,
  orders,
  onAction,
  onNavigate,
  busyId
}: {
  role: Role;
  orders: Order[];
  onAction: (action: string, id: string, version?: number) => Promise<void>;
  onNavigate?: (view: View) => void;
  busyId?: string | null;
}) {
  const [query, setQuery] = useState("");
  const filtered = orders.filter((order) =>
    `${order.id} ${order.buyer} ${order.item} ${order.waybill ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase())
  );

  return (
    <>
      <PageHeading
        eyebrow={role === "finance" ? "Finance projection" : "Order operations"}
        title="Orders & delivery"
        description="Every status transition is validated server-side with optimistic locking."
      >
        {role === "merchant" && onNavigate && (
          <button
            className="btn btn-primary"
            onClick={() => onNavigate("catalog")}
            type="button"
          >
            <Link2 />
            Share checkout links
          </button>
        )}
      </PageHeading>

      <div className="card">
        <div className="card-header">
          <div>
            <h3>{filtered.length} orders in scope</h3>
            <p>Store: Kavindu Stores · currency: LKR</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Search size={16} color="#8490a6" />
            <input
              id="orders-search"
              name="ordersSearch"
              aria-label="Search order, buyer, or waybill"
              className="search"
              placeholder="Search order, buyer, waybill"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order / item</th>
                <th>Buyer</th>
                <th>Total</th>
                <th>Courier / waybill</th>
                <th>State</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((order) => (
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
                    {order.courier ? (
                      <>
                        {order.courier}
                        <div className="muted">{order.waybill}</div>
                      </>
                    ) : (
                      <span className="muted">Not dispatched</span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${statusClass(order.state)}`}>
                      {order.state.replaceAll("_", " ")}
                    </span>
                    {order.address?.city && (
                      <div className="muted" style={{ marginTop: 5 }}>
                        {order.address.city}, {order.address.district}
                      </div>
                    )}
                  </td>
                  <td>
                    {order.state === "ATTEMPT_FAILED" && role === "merchant" ? (
                      <button
                        className="btn btn-secondary"
                        disabled={busyId === order.id}
                        onClick={() => void onAction("reattempt", order.id, order.version)}
                        type="button"
                      >
                        {busyId === order.id ? "Updating..." : "Request reattempt"}
                      </button>
                    ) : order.state === "CONFIRMED" && role === "merchant" ? (
                      <button
                        className="btn btn-primary"
                        disabled={busyId === order.id}
                        onClick={() => void onAction("approve", order.id, order.version)}
                        type="button"
                      >
                        {busyId === order.id ? "Approving..." : "Approve order"}
                      </button>
                    ) : (
                      <span className="muted">
                        v{order.version ?? 1} · {order.updated}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
