"use client";

import { useState } from "react";
import { ChevronRight, LockKeyhole, ShieldCheck } from "lucide-react";
import { demoUsers, type DemoUser, type Role } from "@/lib/demo";

const roleLabels: Record<Role, string> = {
  merchant: "Merchant owner",
  finance: "Finance staff",
  buyer: "Buyer",
  admin: "Platform admin"
};

export function DemoSignIn({
  onSignIn,
  busy
}: {
  onSignIn: (user: DemoUser) => Promise<void>;
  busy?: boolean;
}) {
  const [selectedId, setSelectedId] = useState(demoUsers[0].id);
  const selected = demoUsers.find((item) => item.id === selectedId) ?? demoUsers[0];

  return (
    <main className="auth-page">
      <div className="auth-brand">
        <div className="brand-mark">C</div>
        <div>
          <strong>COD Master</strong>
          <small>Trust & order operations</small>
        </div>
      </div>
      <div className="auth-layout">
        <section className="auth-intro">
          <p className="eyebrow">Local demo workspace</p>
          <h1>Make every COD order easier to trust.</h1>
          <p>
            Explore the complete buyer, merchant, finance and platform-admin journeys with synthetic accounts and PostgreSQL-backed data.
          </p>
          <div className="auth-proof">
            <div>
              <strong>4</strong>
              <span>demo identities</span>
            </div>
            <div>
              <strong>3</strong>
              <span>workflows to explore</span>
            </div>
            <div>
              <strong>0</strong>
              <span>real messages sent</span>
            </div>
          </div>
        </section>
        <section className="auth-card">
          <div className="auth-card-header">
            <div>
              <p className="eyebrow">Choose an identity</p>
              <h2>Enter the demo</h2>
              <p>Each account establishes a role-scoped HTTP-only session.</p>
            </div>
            <ShieldCheck color="#3559e8" />
          </div>
          <div className="account-list">
            {demoUsers.map((user) => (
              <button
                className={`account-option ${selected.id === user.id ? "selected" : ""}`}
                key={user.id}
                onClick={() => setSelectedId(user.id)}
                type="button"
              >
                <span className="avatar">{user.initials}</span>
                <span className="account-copy">
                  <strong>{user.name}</strong>
                  <small>{roleLabels[user.role]}</small>
                  <em>{user.description}</em>
                </span>
                <span className="account-radio" />
              </button>
            ))}
          </div>
          <div className="demo-note">
            <LockKeyhole size={15} />
            <span>Demo mode uses synthetic data. No OTP or external message is sent.</span>
          </div>
          <button
            className="btn btn-primary auth-submit"
            onClick={() => void onSignIn(selected)}
            disabled={busy}
            type="button"
          >
            {busy ? "Signing in..." : `Continue as ${selected.name.split(" ")[0]}`} <ChevronRight />
          </button>
        </section>
      </div>
    </main>
  );
}
