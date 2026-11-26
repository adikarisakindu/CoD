"use client";

import Link from "next/link";
import { ExternalLink, Link2, ShoppingBag } from "lucide-react";
import {
  currency,
  type CheckoutLinkSummary,
  type ProductSummary
} from "@/lib/demo";
import { PageHeading } from "./PageHeading";

export function CatalogView({
  products,
  links,
  onToast
}: {
  products: ProductSummary[];
  links: CheckoutLinkSummary[];
  onToast: (message: string) => void;
}) {
  const activeLinks = links.filter((l) => l.active && !l.expired);
  const expiredLinks = links.filter((l) => !l.active || l.expired);

  const copyLink = async (token: string) => {
    const url = `${window.location.origin}/buy/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      onToast(`Copied ${url} to clipboard.`);
    } catch {
      onToast(`Shareable checkout path: /buy/${token}`);
    }
  };

  return (
    <>
      <PageHeading
        eyebrow="Merchant tools"
        title="Products & links"
        description="Server-priced checkout links stored in PostgreSQL. Buyers confirm exact snapshots."
      />

      <div className="grid-3">
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Active products</h3>
              <p>Server-authoritative pricing</p>
            </div>
            <ShoppingBag color="#3559e8" />
          </div>
          <div className="card-body">
            {products.map((product) => (
              <div className="stat-line" key={product.id}>
                <span>{product.name}</span>
                <strong>{currency(product.unitPriceMinor / 100)}</strong>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3>Active checkout links</h3>
              <p>{activeLinks.length} live · {expiredLinks.length} expired/inactive</p>
            </div>
            <Link2 color="#3559e8" />
          </div>
          <div className="card-body">
            {activeLinks.map((link) => (
              <div className="stat-line" key={link.id}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{link.productName}</div>
                  <div className="muted" style={{ fontSize: 11 }}>
                    /buy/{link.token}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className="btn btn-secondary"
                    onClick={() => void copyLink(link.token)}
                    type="button"
                  >
                    Copy
                  </button>
                  <Link className="btn btn-primary" href={`/buy/${link.token}`}>
                    <ExternalLink />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3>Expired / inactive links</h3>
              <p>Protected from stale orders</p>
            </div>
            <Link2 color="#8490a6" />
          </div>
          <div className="card-body">
            {expiredLinks.length === 0 ? (
              <p className="muted">No expired checkout links.</p>
            ) : (
              expiredLinks.map((link) => (
                <div className="stat-line" key={link.id}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{link.productName}</div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      /buy/{link.token}
                    </div>
                  </div>
                  <Link className="btn btn-secondary" href={`/buy/${link.token}`}>
                    Test 410
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </>
  );
}
