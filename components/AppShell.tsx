"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  CircleDollarSign,
  ClipboardList,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  ShieldCheck,
  Star,
  Truck,
  X
} from "lucide-react";
import {
  demoUsers,
  emptyPayoutSummary,
  type Complaint,
  type CheckoutLinkSummary,
  type DemoUser,
  type NotificationItem,
  type Order,
  type Payout,
  type PayoutSummary,
  type ProductSummary,
  type Role
} from "@/lib/demo";
import { BuyerOrders, BuyerView } from "./BuyerView";
import { CatalogView } from "./CatalogView";
import { ComplaintsView } from "./ComplaintsView";
import { DemoSignIn } from "./DemoSignIn";
import { FinanceView } from "./FinanceView";
import { OrdersView } from "./OrdersView";
import { Overview } from "./Overview";
import { ReviewsView } from "./ReviewsView";
import type { View } from "./PageHeading";
import { ThemeToggle } from "./ThemeToggle";
import { actionRule } from "@/lib/fulfillment";
import { formatDateTime } from "@/lib/format";

const OPEN_COMPLAINT_STATES: Complaint["state"][] = ["OPEN", "IN_REVIEW", "APPEALED"];

const navByRole: Record<Role, { id: View; label: string; icon: typeof LayoutDashboard }[]> = {
  merchant: [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "orders", label: "Orders", icon: Truck },
    { id: "complaints", label: "Complaints", icon: MessagesSquare },
    { id: "reviews", label: "Reviews", icon: Star },
    { id: "catalog", label: "Catalog", icon: Link2 },
    { id: "finance", label: "Finance", icon: CircleDollarSign }
  ],
  finance: [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "finance", label: "Reconciliation", icon: CircleDollarSign },
    { id: "orders", label: "Delivered orders", icon: Truck }
  ],
  buyer: [
    { id: "buyer", label: "Account", icon: ClipboardList },
    { id: "orders", label: "Orders", icon: Truck },
    { id: "complaints", label: "Complaints", icon: MessagesSquare },
    { id: "reviews", label: "Reviews", icon: Star }
  ],
  admin: [
    { id: "overview", label: "Operations", icon: LayoutDashboard },
    { id: "complaints", label: "Review queue", icon: ShieldCheck },
    { id: "reviews", label: "Moderation", icon: Star }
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
  const [demoMode, setDemoMode] = useState(true);
  const [view, setView] = useState<View>("overview");
  // Desktop rail preference and the mobile drawer are independent states: a
  // collapsed rail must never hide the controls that open the drawer.
  const [collapsed, setCollapsed] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [navTooltip, setNavTooltip] = useState<{ label: string; top: number } | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const [orders, setOrders] = useState<Order[]>([]);
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [payoutSummary, setPayoutSummary] = useState<PayoutSummary>(emptyPayoutSummary);
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [links, setLinks] = useState<CheckoutLinkSummary[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);

  // Cross-view focus: an order page asks the complaint form to open, or a
  // notification asks a specific thread to be selected. Consumed on arrival so
  // a manual navigation later does not reopen the same target.
  const [complaintFocusRef, setComplaintFocusRef] = useState<string | null>(null);
  const [complaintFocusOrder, setComplaintFocusOrder] = useState<string | null>(null);
  const [reviewFocusOrder, setReviewFocusOrder] = useState<string | null>(null);
  const [orderFocusRef, setOrderFocusRef] = useState<string | null>(null);

  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: "success" | "error" } | null>(null);

  // Switching identity replaces the session cookie, so any refresh still in
  // flight belongs to the previous role. Superseded refreshes are aborted and
  // their responses ignored instead of surfacing spurious 403 toasts.
  const refreshSeq = useRef(0);
  const refreshController = useRef<AbortController | null>(null);

  const showToast = useCallback((message: string, kind: "success" | "error" = "success") => {
    setToast({ message, kind });
  }, []);

  // The inbox is supporting data: a failure here must not blank the workspace,
  // so the loader stays quiet and the next refresh reconciles the count.
  const loadNotifications = useCallback(async (signal: AbortSignal, isCurrent: () => boolean) => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store", signal });
      if (!isCurrent() || !res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        notifications?: NotificationItem[];
        unreadCount?: number;
      };
      if (!data.ok) return;
      setNotifications(data.notifications ?? []);
      setUnreadCount(Number(data.unreadCount ?? 0));
    } catch (error) {
      if ((error as Error)?.name === "AbortError") return;
    }
  }, []);

  const refreshForUser = useCallback(
    async (user: DemoUser) => {
      const seq = ++refreshSeq.current;
      refreshController.current?.abort();
      const controller = new AbortController();
      refreshController.current = controller;
      const signal = controller.signal;
      const isCurrent = () => seq === refreshSeq.current;

      try {
        const needsComplaints = user.role !== "finance";
        const needsPayouts = user.role === "merchant" || user.role === "finance";
        const needsCatalog = user.role === "merchant";

        const [ordersRes, complaintsRes, payoutsRes, catalogRes] = await Promise.all([
          fetch("/api/orders", { cache: "no-store", signal }),
          needsComplaints ? fetch("/api/complaints", { cache: "no-store", signal }) : null,
          needsPayouts ? fetch("/api/payouts", { cache: "no-store", signal }) : null,
          needsCatalog ? fetch("/api/catalog", { cache: "no-store", signal }) : null
        ]);
        if (!isCurrent()) return;

        const ordersData = (await ordersRes.json()) as {
          ok?: boolean;
          orders?: Order[];
          error?: string;
        };
        if (ordersRes.status === 401 || ordersRes.status === 403) {
          setCurrentUser(null);
          return;
        }
        if (!ordersRes.ok || !ordersData.ok) {
          throw new Error(ordersData.error || "Failed to load orders.");
        }
        setOrders(ordersData.orders ?? []);

        if (complaintsRes) {
          const complaintsData = (await complaintsRes.json()) as {
            ok?: boolean;
            complaints?: Complaint[];
            error?: string;
          };
          if (!complaintsRes.ok || !complaintsData.ok) {
            throw new Error(complaintsData.error || "Failed to load complaints.");
          }
          setComplaints(complaintsData.complaints ?? []);
        } else {
          setComplaints([]);
        }

        if (payoutsRes) {
          const payoutsData = (await payoutsRes.json()) as {
            ok?: boolean;
            payouts?: Payout[];
            summary?: PayoutSummary;
            error?: string;
          };
          if (!payoutsRes.ok || !payoutsData.ok) {
            throw new Error(payoutsData.error || "Failed to load payouts.");
          }
          setPayouts(payoutsData.payouts ?? []);
          setPayoutSummary(payoutsData.summary ?? emptyPayoutSummary());
        } else {
          setPayouts([]);
          setPayoutSummary(emptyPayoutSummary());
        }

        if (catalogRes) {
          const catalogData = (await catalogRes.json()) as {
            ok?: boolean;
            products?: ProductSummary[];
            links?: CheckoutLinkSummary[];
            error?: string;
          };
          if (!catalogRes.ok || !catalogData.ok) {
            throw new Error(catalogData.error || "Failed to load the catalogue.");
          }
          setProducts(catalogData.products ?? []);
          setLinks(catalogData.links ?? []);
        } else {
          setProducts([]);
          setLinks([]);
        }

        await loadNotifications(signal, isCurrent);
      } catch (error) {
        if (!isCurrent() || (error as Error)?.name === "AbortError") return;
        const msg = error instanceof Error ? error.message : "Failed to load data.";
        showToast(msg, "error");
      }
    },
    [loadNotifications, showToast]
  );

  useEffect(() => {
    const hydrateSession = async () => {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        const data = (await res.json()) as {
          ok?: boolean;
          user?: DemoUser | null;
          demoMode?: boolean;
        };
        setDemoMode(data.demoMode !== false);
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

  useEffect(() => {
    try {
      if (window.localStorage.getItem("cod-sidebar") === "1") setCollapsed(true);
    } catch {
      // storage may be unavailable; the rail simply stays expanded
    }
  }, []);

  // The drawer only exists below the rail breakpoint. Leaving the breakpoint
  // closes it so no scrim can linger over the desktop layout.
  useEffect(() => {
    const query = window.matchMedia("(max-width: 900px)");
    const apply = () => {
      setIsMobile(query.matches);
      if (!query.matches) setNavOpen(false);
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  const closeNav = useCallback(() => {
    setNavOpen(false);
    window.requestAnimationFrame(() => menuButtonRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!navOpen) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeNav();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [navOpen, closeNav]);

  useEffect(() => {
    if (!notifOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNotifOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [notifOpen]);

  const showNavTooltip = useCallback(
    (label: string, element: HTMLElement) => {
      if (!collapsed) return;
      const rect = element.getBoundingClientRect();
      setNavTooltip({ label, top: Math.round(rect.top + rect.height / 2) });
    },
    [collapsed]
  );

  const hideNavTooltip = useCallback(() => setNavTooltip(null), []);

  const toggleCollapsed = () => {
    setNavTooltip(null);
    setCollapsed((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem("cod-sidebar", next ? "1" : "0");
      } catch {
        // non-blocking
      }
      return next;
    });
  };

  const navigate = (next: View) => {
    setView(next);
    setNavOpen(false);
    setNotifOpen(false);
  };

  const establishSession = async (user: DemoUser) => {
    setAuthBusy(true);
    // The session cookie changes with this request, so any role-scoped refresh
    // still running for the previous identity has to stop first.
    refreshSeq.current += 1;
    refreshController.current?.abort();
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
    refreshSeq.current += 1;
    refreshController.current?.abort();
    await fetch("/api/auth/session", { method: "DELETE" }).catch(() => undefined);
    setCurrentUser(null);
    setOrders([]);
    setComplaints([]);
    setPayouts([]);
    setPayoutSummary(emptyPayoutSummary());
    setProducts([]);
    setLinks([]);
    setNotifications([]);
    setUnreadCount(0);
    setNotifOpen(false);
  };

  const handleOrderAction = async (
    action: string,
    id: string,
    version?: number,
    details?: Record<string, unknown>
  ): Promise<boolean> => {
    if (!currentUser) return false;
    setBusyOrderId(id);
    try {
      const res = await fetch("/api/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id, version, details })
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showToast(data.error || "Order update rejected by server.", "error");
        return false;
      }

      await refreshForUser(currentUser);
      showToast(`${actionRule(action)?.label ?? "Order update"} recorded.`);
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

  // Reading a notification marks it read, then jumps to the thread it refers to.
  const markNotificationRead = async (item: NotificationItem) => {
    if (!item.readAt) {
      setNotifications((prev) =>
        prev.map((entry) =>
          entry.id === item.id ? { ...entry, readAt: new Date().toISOString() } : entry
        )
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    }
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id })
      });
      const data = (await res.json()) as { ok?: boolean; unreadCount?: number };
      if (res.ok && data.ok) setUnreadCount(Number(data.unreadCount ?? 0));
    } catch {
      // The optimistic mark stands; the next refresh reconciles the counter.
    }
  };

  const markAllNotificationsRead = async () => {
    setNotifications((prev) =>
      prev.map((entry) => ({ ...entry, readAt: entry.readAt ?? new Date().toISOString() }))
    );
    setUnreadCount(0);
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAll: true })
      });
      const data = (await res.json()) as { ok?: boolean; unreadCount?: number };
      if (res.ok && data.ok) setUnreadCount(Number(data.unreadCount ?? 0));
    } catch {
      // Non-blocking; the inbox reloads on the next refresh.
    }
  };

  const openNotification = (item: NotificationItem) => {
    setNotifOpen(false);
    setNavOpen(false);
    void markNotificationRead(item);
    if (item.targetView === "complaints") {
      setComplaintFocusRef(item.targetId);
      setView("complaints");
    } else if (item.targetView === "orders") {
      setOrderFocusRef(item.targetId);
      setView("orders");
    } else {
      setReviewFocusOrder(item.targetId);
      setView("reviews");
    }
  };

  const handleReportIssue = (orderId: string) => {
    setComplaintFocusOrder(orderId);
    setView("complaints");
    setNavOpen(false);
  };

  const handleWriteReview = (orderId: string) => {
    setReviewFocusOrder(orderId);
    setView("reviews");
    setNavOpen(false);
  };

  if (authLoading) {
    return (
      <main className="boot">
        <div className="boot-mark">C</div>
        <p>Verifying session…</p>
      </main>
    );
  }

  if (!currentUser) {
    return (
      <DemoSignIn onSignIn={establishSession} busy={authBusy} demoMode={demoMode} />
    );
  }

  const role = currentUser.role;
  const activeNav = navByRole[role].find((item) => item.id === view) ?? navByRole[role][0];
  const pageTitle = activeNav.label;
  const todayColombo = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo"
  }).format(new Date());

  const openComplaintTotal = complaints.filter((c) =>
    OPEN_COMPLAINT_STATES.includes(c.state)
  ).length;
  const unreconciledCount = payouts.filter(
    (p) => p.status !== "MATCHED" && p.resolutionState !== "RESOLVED"
  ).length;

  const navBadge = (id: View): number | null => {
    if (id === "complaints") {
      return openComplaintTotal > 0 ? openComplaintTotal : null;
    }
    if (id === "finance") {
      return unreconciledCount > 0 ? unreconciledCount : null;
    }
    return null;
  };

  const contextLabel = currentUser.store ?? "Buyer account";

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div className={`shell ${collapsed && !isMobile ? "is-collapsed" : ""}`}>
        {isMobile && navOpen && (
          <button
            className="scrim"
            aria-label="Close navigation"
            onClick={closeNav}
            type="button"
          />
        )}

        <aside
          id="app-sidebar"
          className={`sidebar ${navOpen ? "is-open" : ""}`}
          aria-label="Workspace navigation"
          inert={isMobile && !navOpen ? true : undefined}
        >
          <div className="sidebar-head">
            <div className="brand">
              <div className="brand-mark" aria-hidden="true">
                C
              </div>
              <div className="brand-text">
                <span className="brand-name">
                  COD <em>Master</em>
                </span>
                <span className="brand-sub">Order operations</span>
              </div>
            </div>
            <button
              className="collapse-btn"
              onClick={toggleCollapsed}
              aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
              aria-expanded={!collapsed}
              aria-controls="app-sidebar"
              title={collapsed ? "Expand navigation" : "Collapse navigation"}
              type="button"
            >
              {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
            </button>
            {isMobile && navOpen && (
              <button
                ref={closeButtonRef}
                className="icon-btn nav-close"
                onClick={closeNav}
                aria-label="Close navigation"
                type="button"
              >
                <X />
              </button>
            )}
          </div>

          <div className="sidebar-scroll">
            <div className="nav-group">
              <div className="nav-label">Workspace</div>
              <nav className="nav-list">
                {navByRole[role].map(({ id, label, icon: Icon }) => {
                  const badge = navBadge(id);
                  return (
                    <button
                      className="nav-item"
                      key={id}
                      onClick={() => navigate(id)}
                      aria-current={view === id ? "page" : undefined}
                      aria-label={collapsed && !isMobile ? label : undefined}
                      aria-describedby={
                        !isMobile && collapsed && navTooltip?.label === label
                          ? "nav-tooltip"
                          : undefined
                      }
                      onMouseEnter={(event) => showNavTooltip(label, event.currentTarget)}
                      onMouseLeave={hideNavTooltip}
                      onFocus={(event) => showNavTooltip(label, event.currentTarget)}
                      onBlur={hideNavTooltip}
                      type="button"
                    >
                      <Icon aria-hidden="true" />
                      <span>{label}</span>
                      {badge !== null && <span className="nav-count">{badge}</span>}
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="nav-group">
              <div className="nav-label">Account</div>
              <nav className="nav-list">
                <button
                  className="nav-item"
                  onClick={() => {
                    setNotifOpen(true);
                    if (isMobile) setNavOpen(false);
                  }}
                  aria-label={collapsed && !isMobile ? "Notifications" : undefined}
                  aria-describedby={
                    !isMobile && collapsed && navTooltip?.label === "Notifications"
                      ? "nav-tooltip"
                      : undefined
                  }
                  onMouseEnter={(event) => showNavTooltip("Notifications", event.currentTarget)}
                  onMouseLeave={hideNavTooltip}
                  onFocus={(event) => showNavTooltip("Notifications", event.currentTarget)}
                  onBlur={hideNavTooltip}
                  type="button"
                >
                  <Bell aria-hidden="true" />
                  <span>Notifications</span>
                  {unreadCount > 0 && <span className="nav-count">{unreadCount}</span>}
                </button>
              </nav>
            </div>
          </div>

          <div className="sidebar-foot">
            <div className="user-chip">
              <div className="avatar" aria-hidden="true">
                {currentUser.initials}
              </div>
              <div className="user-meta">
                <strong>{currentUser.name}</strong>
                <span>{roleLabels[role]}</span>
              </div>
            </div>
          </div>
        </aside>

        <div className="workspace">
          <header className="topbar">
            <button
              ref={menuButtonRef}
              className="icon-btn mobile-menu"
              onClick={() => setNavOpen(true)}
              aria-label="Open navigation"
              aria-expanded={navOpen}
              aria-controls="app-sidebar"
              type="button"
            >
              <Menu />
            </button>
            <div className="topbar-context">
              <span className="topbar-crumb">{contextLabel}</span>
              <span className="topbar-title">{pageTitle}</span>
            </div>
            <div className="topbar-actions">
              <span className="topbar-date">{todayColombo}</span>
              <div className="notif-wrap">
                <button
                  className="icon-btn notif-btn"
                  aria-label={
                    unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"
                  }
                  aria-expanded={notifOpen}
                  aria-controls="notification-panel"
                  title="Notifications"
                  onClick={() => setNotifOpen((previous) => !previous)}
                  type="button"
                >
                  <Bell />
                  {unreadCount > 0 && (
                    <span className="notif-dot" aria-hidden="true">
                      {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <>
                    <button
                      className="notif-scrim"
                      aria-label="Close notifications"
                      onClick={() => setNotifOpen(false)}
                      type="button"
                    />
                    <div
                      className="notification-panel"
                      id="notification-panel"
                      role="dialog"
                      aria-label="Notifications"
                    >
                      <div className="notif-head">
                        <strong>Notifications</strong>
                        <div className="notif-head-actions">
                          {unreadCount > 0 && (
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => void markAllNotificationsRead()}
                              type="button"
                            >
                              Mark all read
                            </button>
                          )}
                          <button
                            className="icon-btn"
                            aria-label="Close notifications"
                            onClick={() => setNotifOpen(false)}
                            type="button"
                          >
                            <X />
                          </button>
                        </div>
                      </div>
                      {notifications.length === 0 ? (
                        <div className="empty compact">
                          <p>Nothing yet. Complaint replies and released reviews appear here.</p>
                        </div>
                      ) : (
                        <ul className="notif-list">
                          {notifications.map((item) => (
                            <li key={item.id}>
                              <button
                                className={`notif-item ${item.readAt ? "" : "is-unread"}`}
                                onClick={() => openNotification(item)}
                                type="button"
                              >
                                <span className="notif-item-head">
                                  <strong>{item.title}</strong>
                                  {!item.readAt && <span className="notif-mark" aria-hidden="true" />}
                                </span>
                                <span className="notif-body">{item.body}</span>
                                <span className="notif-time">
                                  {formatDateTime(item.createdAt)}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}
              </div>
              <ThemeToggle />
              <button
                className="icon-btn"
                aria-label="Refresh data"
                title="Refresh data"
                onClick={() => void refreshForUser(currentUser)}
                type="button"
              >
                <RefreshCw />
              </button>
              {demoMode ? (
                <select
                  id="role-switch"
                  name="role"
                  className="select-sm"
                  value={role}
                  disabled={authBusy}
                  onChange={(event) => {
                    const nextUser = demoUsers.find((u) => u.role === event.target.value);
                    if (nextUser) void establishSession(nextUser);
                  }}
                  aria-label="Switch demo account"
                  title="Switch demo account"
                >
                  <option value="merchant">Merchant</option>
                  <option value="finance">Finance</option>
                  <option value="buyer">Buyer</option>
                  <option value="admin">Admin</option>
                </select>
              ) : (
                <span className="pill neutral plain" title="Role is fixed by your account">
                  {roleLabels[role]}
                </span>
              )}
              <button
                className="icon-btn"
                aria-label="Sign out"
                title="Sign out"
                onClick={() => void signOut()}
                type="button"
              >
                <LogOut />
              </button>
            </div>
          </header>

          <main className="main" id="main">
            {role === "buyer" && view === "buyer" && (
              <BuyerView
                user={currentUser}
                orders={orders}
                onAction={(action, id, version, details) =>
                  handleOrderAction(action, id, version, details)
                }
                busyId={busyOrderId}
                onReportIssue={handleReportIssue}
                onWriteReview={handleWriteReview}
                focusOrderRef={orderFocusRef}
                onFocusConsumed={() => setOrderFocusRef(null)}
              />
            )}
            {role === "buyer" && view === "orders" && (
              <BuyerOrders
                orders={orders}
                onAction={(action, id, version, details) =>
                  handleOrderAction(action, id, version, details)
                }
                busyId={busyOrderId}
                onReportIssue={handleReportIssue}
                onWriteReview={handleWriteReview}
                focusOrderRef={orderFocusRef}
                onFocusConsumed={() => setOrderFocusRef(null)}
              />
            )}
            {role !== "buyer" && view === "overview" && (
              <Overview
                role={role}
                orders={orders}
                complaints={complaints}
                payouts={payouts}
                summary={payoutSummary}
                onNavigate={navigate}
              />
            )}
            {role !== "buyer" && view === "orders" && (
              <OrdersView
                role={role}
                orders={orders}
                onAction={(action, id, version, details) =>
                  handleOrderAction(action, id, version, details)
                }
                onNavigate={navigate}
                busyId={busyOrderId}
                onReportIssue={role === "merchant" ? handleReportIssue : undefined}
                onWriteReview={role === "merchant" ? handleWriteReview : undefined}
                focusOrderRef={orderFocusRef}
                onFocusConsumed={() => setOrderFocusRef(null)}
              />
            )}
            {view === "complaints" && role !== "finance" && (
              <ComplaintsView
                role={role}
                complaints={complaints}
                orders={orders}
                initialOrderId={complaintFocusOrder}
                focusRef={complaintFocusRef}
                onFocusConsumed={() => setComplaintFocusRef(null)}
                onOrderFocusConsumed={() => setComplaintFocusOrder(null)}
                onChanged={() => {
                  if (currentUser) void refreshForUser(currentUser);
                }}
                onToast={showToast}
              />
            )}
            {view === "reviews" && (
              <ReviewsView
                role={role}
                focusOrderRef={reviewFocusOrder}
                onFocusConsumed={() => setReviewFocusOrder(null)}
                onToast={showToast}
              />
            )}
            {(role === "merchant" || role === "finance") && view === "finance" && (
              <FinanceView
                payouts={payouts}
                summary={payoutSummary}
                onToast={showToast}
                onChanged={() => {
                  if (currentUser) void refreshForUser(currentUser);
                }}
              />
            )}
            {role === "merchant" && view === "catalog" && (
              <CatalogView
                products={products}
                links={links}
                onToast={showToast}
                onChanged={() => {
                  if (currentUser) void refreshForUser(currentUser);
                }}
              />
            )}
          </main>
        </div>
      </div>

      {!isMobile && collapsed && navTooltip && (
        <div className="nav-tooltip" id="nav-tooltip" role="tooltip" style={{ top: navTooltip.top }}>
          {navTooltip.label}
        </div>
      )}

      {toast && (
        <div
          className={`toast ${toast.kind === "error" ? "is-error" : "is-success"}`}
          role={toast.kind === "error" ? "alert" : "status"}
        >
          {toast.kind === "error" ? <AlertCircle /> : <CheckCircle2 />}
          <span>{toast.message}</span>
        </div>
      )}
    </>
  );
}