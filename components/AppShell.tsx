"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  CircleDollarSign,
  ClipboardList,
  LayoutDashboard,
  Link2,
  PackageCheck,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Truck,
  UserRound
} from "lucide-react";
import {
  demoUsers,
  type Case,
  type CaseCategory,
  type CheckoutLinkSummary,
  type DemoUser,
  type Order,
  type Payout,
  type ProductSummary,
  type Role
} from "@/lib/demo";
import { BuyerOrders, BuyerView } from "./BuyerView";
import { CasesView } from "./CasesView";
import { CatalogView } from "./CatalogView";
import { DemoSignIn } from "./DemoSignIn";
import { FinanceView } from "./FinanceView";
import { OrdersView } from "./OrdersView";
import { Overview } from "./Overview";
import type { View } from "./PageHeading";

const navByRole: Record<Role, { id: View; label: string; icon: typeof LayoutDashboard }[]> = {
  merchant: [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "orders", label: "Orders & delivery", icon: Truck },
    { id: "cases", label: "Recovery cases", icon: ShieldCheck },
    { id: "catalog", label: "Products & links", icon: Link2 },
    { id: "finance", label: "COD finance", icon: CircleDollarSign }
  ],
  finance: [
    { id: "overview", label: "Finance overview", icon: LayoutDashboard },
    { id: "finance", label: "Reconciliation", icon: CircleDollarSign },
    { id: "orders", label: "Delivered orders", icon: PackageCheck }
  ],
  buyer: [
    { id: "buyer", label: "My account", icon: UserRound },
    { id: "orders", label: "My orders", icon: ClipboardList }
  ],
  admin: [
    { id: "overview", label: "Operations", icon: LayoutDashboard },
    { id: "admin", label: "Assigned cases", icon: ShieldCheck },
    { id: "cases", label: "AI triage", icon: Sparkles }
  ]
};

const roleLabels: Record<Role, string> = {
  merchant: "Merchant owner",
  finance: "Finance staff",
  buyer: "Buyer",
  admin: "Platform admin"
};

function defaultViewForRole(role: Role): View {
  return role === "buyer" ? "buyer" : "overview";
}

export function AppShell() {
  const [currentUser, setCurrentUser] = useState<DemoUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [view, setView] = useState<View>("overview");

  const [orders, setOrders] = useState<Order[]>([]);
  const [cases, setCases] = useState<Case[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [links, setLinks] = useState<CheckoutLinkSummary[]>([]);

  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: "success" | "error" } | null>(null);

  const showToast = useCallback((message: string, kind: "success" | "error" = "success") => {
    setToast({ message, kind });
  }, []);

  const refreshForUser = useCallback(
    async (user: DemoUser) => {
      try {
        const requests: Promise<Response>[] = [
          fetch("/api/orders", { cache: "no-store" })
        ];

        const needsCases = user.role === "merchant" || user.role === "admin";
        const needsPayouts = user.role === "merchant" || user.role === "finance";
        const needsCatalog = user.role === "merchant";

        if (needsCases) requests.push(fetch("/api/cases", { cache: "no-store" }));
        if (needsPayouts) requests.push(fetch("/api/payouts", { cache: "no-store" }));
        if (needsCatalog) requests.push(fetch("/api/catalog", { cache: "no-store" }));

        const responses = await Promise.all(requests);
        let idx = 0;

        const ordersRes = responses[idx++];
        const ordersData = (await ordersRes.json()) as {
          ok?: boolean;
          orders?: Order[];
          error?: string;
        };
        if (!ordersRes.ok || !ordersData.ok) {
          throw new Error(ordersData.error || "Failed to load orders from PostgreSQL.");
        }
        setOrders(ordersData.orders ?? []);

        if (needsCases) {
          const casesRes = responses[idx++];
          const casesData = (await casesRes.json()) as {
            ok?: boolean;
            cases?: Case[];
            error?: string;
          };
          if (!casesRes.ok || !casesData.ok) {
            throw new Error(casesData.error || "Failed to load cases from PostgreSQL.");
          }
          setCases(casesData.cases ?? []);
        } else {
          setCases([]);
        }

        if (needsPayouts) {
          const payoutsRes = responses[idx++];
          const payoutsData = (await payoutsRes.json()) as {
            ok?: boolean;
            payouts?: Payout[];
            error?: string;
          };
          if (!payoutsRes.ok || !payoutsData.ok) {
            throw new Error(payoutsData.error || "Failed to load payouts from PostgreSQL.");
          }
          setPayouts(payoutsData.payouts ?? []);
        } else {
          setPayouts([]);
        }

        if (needsCatalog) {
          const catalogRes = responses[idx++];
          const catalogData = (await catalogRes.json()) as {
            ok?: boolean;
            products?: ProductSummary[];
            links?: CheckoutLinkSummary[];
            error?: string;
          };
          if (!catalogRes.ok || !catalogData.ok) {
            throw new Error(catalogData.error || "Failed to load catalog from PostgreSQL.");
          }
          setProducts(catalogData.products ?? []);
          setLinks(catalogData.links ?? []);
        } else {
          setProducts([]);
          setLinks([]);
        }
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : "Failed to load data from PostgreSQL.";
        showToast(msg, "error");
      }
    },
    [showToast]
  );

  useEffect(() => {
    const hydrateSession = async () => {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        const data = (await res.json()) as { ok?: boolean; user?: DemoUser | null };
        if (res.ok && data.ok && data.user) {
          setCurrentUser(data.user);
          setView(defaultViewForRole(data.user.role));
          await refreshForUser(data.user);
        }
      } catch {
        showToast("Could not verify active session.", "error");
      } finally {
        setAuthLoading(false);
      }
    };
    void hydrateSession();
  }, [refreshForUser, showToast]);

  useEffect(() => {
    if (toast) {
      const timer = window.setTimeout(() => setToast(null), 3500);
      return () => window.clearTimeout(timer);
    }
  }, [toast]);

  const establishSession = async (user: DemoUser) => {
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id })
      });
      const data = (await res.json()) as {
        ok?: boolean;
        user?: DemoUser;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.user) {
        throw new Error(data.error || "Failed to create session.");
      }
      setCurrentUser(data.user);
      setView(defaultViewForRole(data.user.role));
      await refreshForUser(data.user);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Could not establish session.",
        "error"
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = async () => {
    await fetch("/api/auth/session", { method: "DELETE" }).catch(() => undefined);
    setCurrentUser(null);
    setOrders([]);
    setCases([]);
    setPayouts([]);
    setProducts([]);
    setLinks([]);
  };

  const handleOrderAction = async (
    action: string,
    id: string,
    version?: number
  ): Promise<boolean> => {
    if (!currentUser) return false;
    setBusyOrderId(id);
    try {
      const res = await fetch("/api/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id, version })
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showToast(data.error || "Order update rejected by server.", "error");
        return false;
      }

      await refreshForUser(currentUser);
      showToast(
        action === "reattempt"
          ? "Reattempt approved and saved in PostgreSQL."
          : "Order approved and saved in PostgreSQL."
      );
      return true;
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Network error while updating order.",
        "error"
      );
      return false;
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleSaveCaseDecision = async (
    id: string,
    category: CaseCategory,
    reviewerNote: string,
    version?: number
  ): Promise<boolean> => {
    if (!currentUser) return false;
    try {
      const res = await fetch("/api/cases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, category, reviewerNote, version })
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showToast(data.error || "Failed to save case decision.", "error");
        return false;
      }

      await refreshForUser(currentUser);
      showToast(`Case ${id} decision saved in PostgreSQL.`);
      return true;
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Network error while saving case.",
        "error"
      );
      return false;
    }
  };

  if (authLoading) {
    return (
      <main className="auth-page" style={{ display: "grid", placeItems: "center" }}>
        <p className="muted">Checking session...</p>
      </main>
    );
  }

  if (!currentUser) {
    return <DemoSignIn onSignIn={establishSession} busy={authBusy} />;
  }

  const role = currentUser.role;
  const activeNav = navByRole[role].find((item) => item.id === view) ?? navByRole[role][0];
  const pageTitle = activeNav.label;
  const todayColombo = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Colombo"
  }).format(new Date());

  const openAttentionCount = cases.filter((c) => c.state !== "RESOLVED").length;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">C</div>
          <div>
            <strong>COD Master</strong>
            <small>Trust & order operations</small>
          </div>
        </div>
        <div className="nav-label">Workspace</div>
        <nav className="nav">
          {navByRole[role].map(({ id, label, icon: Icon }) => (
            <button
              className={view === id ? "active" : ""}
              key={id}
              onClick={() => setView(id)}
              type="button"
            >
              <Icon />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="nav-label">Account</div>
        <nav className="nav">
          <button
            onClick={() => showToast("Settings are scoped to the selected store.")}
            type="button"
          >
            <Settings />
            <span>Settings</span>
          </button>
          <button
            onClick={() =>
              showToast(`${openAttentionCount} open case(s) in current queue.`)
            }
            type="button"
          >
            <Bell />
            <span>
              Notifications <span className="badge amber">{openAttentionCount}</span>
            </span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="user-chip">
            <div className="avatar">{currentUser.initials}</div>
            <div>
              <strong>{currentUser.name}</strong>
              <small>{roleLabels[role]}</small>
            </div>
          </div>
        </div>
      </aside>

      <section className="content">
        <header className="topbar">
          <div>
            <h1>{pageTitle}</h1>
            <p>{todayColombo} · Colombo time</p>
          </div>
          <div className="role-switch">
            <span>Demo account</span>
            <select
              id="role-switch"
              name="role"
              className="select"
              value={role}
              disabled={authBusy}
              onChange={(event) => {
                const nextUser = demoUsers.find((u) => u.role === event.target.value);
                if (nextUser) void establishSession(nextUser);
              }}
              aria-label="Switch demo account"
            >
              <option value="merchant">Merchant owner</option>
              <option value="finance">Finance staff</option>
              <option value="buyer">Buyer</option>
              <option value="admin">Platform admin</option>
            </select>
            <button
              className="btn btn-secondary"
              aria-label="Refresh data"
              onClick={() => void refreshForUser(currentUser)}
              type="button"
            >
              <RefreshCw />
            </button>
            <button
              className="btn btn-secondary"
              aria-label="Sign out"
              onClick={() => void signOut()}
              type="button"
            >
              <UserRound />
            </button>
          </div>
        </header>

        <main className="main">
          {role === "buyer" && view === "buyer" && (
            <BuyerView
              orders={orders}
              onAction={async (action, id, version) => {
                await handleOrderAction(action, id, version);
              }}
              busyId={busyOrderId}
            />
          )}
          {role === "buyer" && view === "orders" && <BuyerOrders orders={orders} />}
          {role !== "buyer" && view === "overview" && (
            <Overview
              role={role}
              orders={orders}
              cases={cases}
              payouts={payouts}
              onNavigate={setView}
            />
          )}
          {role !== "buyer" && view === "orders" && (
            <OrdersView
              role={role}
              orders={orders}
              onAction={async (action, id, version) => {
                await handleOrderAction(action, id, version);
              }}
              onNavigate={setView}
              busyId={busyOrderId}
            />
          )}
          {(role === "merchant" || role === "admin") &&
            (view === "cases" || (role === "admin" && view === "admin")) && (
              <CasesView
                cases={cases}
                onSaveDecision={handleSaveCaseDecision}
                onOrderAction={(action, id) => handleOrderAction(action, id)}
                admin={role === "admin"}
              />
            )}
          {(role === "merchant" || role === "finance") && view === "finance" && (
            <FinanceView payouts={payouts} />
          )}
          {role === "merchant" && view === "catalog" && (
            <CatalogView products={products} links={links} onToast={(m) => showToast(m)} />
          )}
        </main>
      </section>

      {toast && (
        <div
          className="toast"
          style={
            toast.kind === "error"
              ? { background: "#7f1d1d", border: "1px solid #fecaca" }
              : undefined
          }
        >
          {toast.kind === "error" ? <AlertCircle /> : <CheckCircle2 />}
          {toast.message}
        </div>
      )}
    </div>
  );
}
