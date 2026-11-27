"use client";

import { useState } from "react";
import { ChevronRight, LockKeyhole, ShieldCheck } from "lucide-react";
import { demoUsers, type DemoUser } from "@/lib/demo";

export function DemoSignIn({
  onSignIn,
  busy,
  demoMode = true
}: {
  onSignIn: (user: DemoUser) => Promise<void>;
  busy?: boolean;
  demoMode?: boolean;
}) {
  const [selectedId, setSelectedId] = useState(demoUsers[0].id);
  const selected = demoUsers.find((item) => item.id === selectedId) ?? demoUsers[0];

  return (
    <main className="auth">
      <section className="auth-intro">
        <div>
          <div className="auth-brand">
            <div className="brand-mark" aria-hidden="true">
              C
            </div>
            <span className="brand-name">
              COD <em>Master</em>
            </span>
          </div>

          <div className="auth-copy">
            <p className="eyebrow" style={{ marginTop: 52 }}>
              Local demo workspace
            </p>
            <h1 className="auth-title">Every transaction. In control.</h1>
            <p className="auth-lede">
              Manage commerce operations with confidence. Orders, delivery recovery, dispute
              evidence and COD settlement share one precise, auditable workspace.
            </p>

            <div className="auth-stats">
              <div className="auth-stat">
                <strong>4</strong>
                <span>demo identities</span>
              </div>
              <div className="auth-stat">
                <strong>3</strong>
                <span>workflows to explore</span>
              </div>
              <div className="auth-stat">
                <strong>0</strong>
                <span>real messages sent</span>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-foot">
          <span>COD-Master · Colombo operations</span>
          <span>PostgreSQL-backed demo</span>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-form">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <p className="eyebrow">
              {demoMode ? "Choose an identity" : "Organisation sign-in"}
            </p>
            <ShieldCheck size={16} color="var(--accent)" aria-label="Role-scoped session" />
          </div>
          <h2>{demoMode ? "Enter the demo" : "Demo sign-in is disabled"}</h2>
          <p>
            {demoMode
              ? "Each account establishes a role-scoped HTTP-only session that expires after 7 days."
              : "This environment does not allow demo identities. Connect your organisation's identity provider to issue invitations before granting access."}
          </p>

          {demoMode ? (
            <>
              <div className="identity-list" role="radiogroup" aria-label="Demo identity">
                {demoUsers.map((user) => {
                  const isSelected = selected.id === user.id;
                  return (
                    <label className={`identity ${isSelected ? "is-selected" : ""}`} key={user.id}>
                      <input
                        className="sr-only"
                        type="radio"
                        name="demo-identity"
                        value={user.id}
                        checked={isSelected}
                        onChange={() => setSelectedId(user.id)}
                      />
                      <span className="avatar" aria-hidden="true">
                        {user.initials}
                      </span>
                      <span className="identity-copy">
                        <strong>{user.name}</strong>
                        <span>{user.description}</span>
                      </span>
                      <span className="radio-dot" aria-hidden="true" />
                    </label>
                  );
                })}
              </div>

              <div className="demo-note">
                <LockKeyhole aria-hidden="true" />
                <span>
                  Demo mode uses synthetic data. No OTP or external message is sent and no live
                  payment is taken.
                </span>
              </div>

              <button
                className="btn btn-primary auth-submit"
                onClick={() => void onSignIn(selected)}
                disabled={busy}
                type="button"
              >
                {busy ? "Signing in…" : `Continue as ${selected.name.split(" ")[0]}`}
                <ChevronRight />
              </button>
            </>
          ) : (
            <div className="demo-note" role="status">
              <LockKeyhole aria-hidden="true" />
              <span>
                Sign-in order: invitation email, identity provider authentication, then role
                assignment. Self-selecting a role is not permitted.
              </span>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}