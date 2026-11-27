"use client";

import Link from "next/link";
import { Copy, ExternalLink, Link2 } from "lucide-react";
import {
  type CheckoutLinkSummary,
  type ProductSummary
} from "@/lib/demo";
import { money } from "@/lib/format";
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
  const inactiveLinks = links.filter((l) => !l.active || l.expired);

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
        title="Catalog & checkout links"
        description="Share a link and the buyer confirms an exact snapshot of the item, delivery fee and LKR total. Prices are locked when the order is placed."
        meta={[
          { label: "Products", value: String(products.length) },
          { label: "Live links", value: String(activeLinks.length) }
        ]}
      />

      <div className="catalog-grid">
        <section className="panel" aria-labelledby="products-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="products-title">
                Products
              </h2>
              <p className="panel-sub">Prices you control · locked at checkout</p>
            </div>
            <span className="pill neutral plain">{products.length} items</span>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col" className="num">
                    Unit price
                  </th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.id}>
                    <td>
                      <span className="cell-main" style={{ fontVariantNumeric: "normal" }}>
                        {product.name}
                      </span>
                      <span className="cell-sub">{product.description}</span>
                    </td>
                    <td className="num nowrap">{money(product.unitPriceMinor / 100)}</td>
                    <td>
                      <span className={`pill ${product.active ? "ok" : "neutral"}`}>
                        {product.active ? "Active" : "Inactive"}
                      </span>
                    </td>
                  </tr>
                ))}
                {products.length === 0 && (
                  <tr>
                    <td colSpan={3}>
                      <div className="empty">No products in this store yet.</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="panel-foot">
            <span>Order totals are recalculated when an order is created.</span>
            <span>LKR</span>
          </div>
        </section>

        <div className="overview-stack">
          <section className="panel" aria-labelledby="links-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="links-title">
                  Live checkout links
                </h2>
                <p className="panel-sub">
                  {activeLinks.length} live · {inactiveLinks.length} expired or inactive
                </p>
              </div>
              <Link2 size={15} color="var(--accent)" aria-hidden="true" />
            </div>
            <div className="link-list">
              {activeLinks.map((link) => (
                <div className="link-row" key={link.id}>
                  <div className="link-copy">
                    <strong>{link.productName}</strong>
                    <code>/buy/{link.token}</code>
                    <span className="link-price">
                      {money(link.unitPriceMinor / 100)} · delivery{" "}
                      {money(link.deliveryFeeMinor / 100)}
                    </span>
                  </div>
                  <div className="link-actions">
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => void copyLink(link.token)}
                      type="button"
                      aria-label={`Copy checkout link for ${link.productName}`}
                    >
                      <Copy />
                      Copy
                    </button>
                    <Link
                      className="btn btn-primary btn-sm"
                      href={`/buy/${link.token}`}
                      aria-label={`Open checkout for ${link.productName}`}
                    >
                      <ExternalLink />
                      Open
                    </Link>
                  </div>
                </div>
              ))}
              {activeLinks.length === 0 && (
                <div className="empty">No live checkout links.</div>
              )}
            </div>
          </section>

          <section className="panel" aria-labelledby="inactive-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="inactive-title">
                  Expired & inactive
                </h2>
                <p className="panel-sub">Closed links cannot take new orders</p>
              </div>
            </div>
            <div className="link-list">
              {inactiveLinks.length === 0 ? (
                <div className="empty">No expired checkout links.</div>
              ) : (
                inactiveLinks.map((link) => (
                  <div className="link-row is-inactive" key={link.id}>
                    <div className="link-copy">
                      <strong>{link.productName}</strong>
                      <code>/buy/{link.token}</code>
                      <span className="link-price">
                        {link.expired ? "Expired" : "Inactive"}
                      </span>
                    </div>
                    <div className="link-actions">
                      <Link
                        className="btn btn-secondary btn-sm"
                        href={`/buy/${link.token}`}
                        title="Open the buyer view for a closed link"
                      >
                        Preview
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}