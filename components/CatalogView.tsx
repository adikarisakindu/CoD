"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Archive,
  Copy,
  ExternalLink,
  Link2,
  Pencil,
  Plus,
  RotateCcw,
  X
} from "lucide-react";
import { type CheckoutLinkSummary, type ProductSummary } from "@/lib/demo";
import { money } from "@/lib/format";
import { PageHeading } from "./PageHeading";

// Mirrors lib/catalog.ts without importing the Node crypto module into the
// browser bundle. The server revalidates every limit before writing.
const LIMITS = {
  productName: 120,
  productSku: 40,
  productDescription: 600,
  productStock: 100_000,
  imageUrl: 500,
  quantity: 20,
  maxUses: 1000,
  customerLabel: 80,
  note: 240
} as const;

type ProductDraft = {
  name: string;
  description: string;
  sku: string;
  imageUrl: string;
  price: string;
  stock: string;
  active: boolean;
};

type LinkDraft = {
  productId: string;
  price: string;
  deliveryFee: string;
  quantity: string;
  singleUse: boolean;
  maxUses: string;
  expiresAt: string;
  customerLabel: string;
  note: string;
};

const emptyProductDraft: ProductDraft = {
  name: "",
  description: "",
  sku: "",
  imageUrl: "",
  price: "",
  stock: "0",
  active: true
};

function minorFromDecimal(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const minor = Math.round(Number(trimmed) * 100);
  return Number.isSafeInteger(minor) ? minor : null;
}

function decimalFromMinor(value: number): string {
  return (value / 100).toFixed(2);
}

function productDraftFrom(product: ProductSummary): ProductDraft {
  return {
    name: product.name,
    description: product.description,
    sku: product.sku ?? "",
    imageUrl: product.imageUrl ?? "",
    price: decimalFromMinor(product.unitPriceMinor),
    stock: String(product.stockQuantity),
    active: product.active
  };
}

function linkStatus(link: CheckoutLinkSummary): { label: string; tone: string } {
  if (link.exhausted) return { label: "Usage limit reached", tone: "warn" };
  if (link.expired) return { label: "Expired", tone: "neutral" };
  if (!link.active) return { label: "Inactive", tone: "neutral" };
  return { label: "Live", tone: "ok" };
}

export function CatalogView({
  products,
  links,
  onToast,
  onChanged
}: {
  products: ProductSummary[];
  links: CheckoutLinkSummary[];
  onToast: (message: string, kind?: "success" | "error") => void;
  onChanged: () => void | Promise<void>;
}) {
  const [productFormOpen, setProductFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductSummary | null>(null);
  const [productDraft, setProductDraft] = useState<ProductDraft>(emptyProductDraft);
  const [productError, setProductError] = useState("");
  const [productBusy, setProductBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const [linkFormOpen, setLinkFormOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState<LinkDraft>({
    productId: "",
    price: "",
    deliveryFee: "250.00",
    quantity: "1",
    singleUse: false,
    maxUses: "",
    expiresAt: "",
    customerLabel: "",
    note: ""
  });
  const [linkError, setLinkError] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);
  const [createdLink, setCreatedLink] = useState<CheckoutLinkSummary | null>(null);

  const sellableProducts = useMemo(
    () => products.filter((product) => !product.archived && product.active),
    [products]
  );
  const liveLinks = links.filter(
    (link) => link.active && !link.expired && !link.exhausted
  );
  const closedLinks = links.filter(
    (link) => !link.active || link.expired || link.exhausted
  );

  const openProductForm = (product?: ProductSummary) => {
    setEditingProduct(product ?? null);
    setProductDraft(product ? productDraftFrom(product) : emptyProductDraft);
    setProductError("");
    setProductFormOpen(true);
    setLinkFormOpen(false);
  };

  const closeProductForm = () => {
    setProductFormOpen(false);
    setEditingProduct(null);
    setProductError("");
  };

  const openLinkForm = () => {
    const product = sellableProducts[0];
    setLinkDraft({
      productId: product?.id ?? "",
      price: product ? decimalFromMinor(product.unitPriceMinor) : "",
      deliveryFee: "250.00",
      quantity: "1",
      singleUse: false,
      maxUses: "",
      expiresAt: "",
      customerLabel: "",
      note: ""
    });
    setLinkError("");
    setLinkFormOpen(true);
    setProductFormOpen(false);
  };

  const submitProduct = async () => {
    setProductError("");
    if (!productDraft.name.trim()) {
      setProductError("Product name is required.");
      return;
    }
    const unitPriceMinor = minorFromDecimal(productDraft.price);
    if (unitPriceMinor === null || unitPriceMinor <= 0) {
      setProductError("Unit price must be a positive LKR amount with at most two decimals.");
      return;
    }
    const stockQuantity = Number(productDraft.stock);
    if (!Number.isInteger(stockQuantity) || stockQuantity < 0) {
      setProductError("Stock must be a whole number, zero or greater.");
      return;
    }

    setProductBusy(true);
    try {
      const payload = {
        name: productDraft.name.trim(),
        description: productDraft.description.trim(),
        sku: productDraft.sku.trim() || null,
        imageUrl: productDraft.imageUrl.trim() || null,
        unitPriceMinor,
        stockQuantity,
        active: productDraft.active
      };
      const res = await fetch(
        editingProduct ? `/api/products/${editingProduct.id}` : "/api/products",
        {
          method: editingProduct ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setProductError(data.error || "The product could not be saved.");
        return;
      }
      onToast(editingProduct ? "Product updated." : "Product created.");
      closeProductForm();
      await onChanged();
    } catch {
      setProductError("Network error while saving the product.");
    } finally {
      setProductBusy(false);
    }
  };

  const toggleArchive = async (product: ProductSummary) => {
    setRowBusyId(product.id);
    try {
      const res = await fetch(`/api/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: product.archived ? "restore" : "archive" })
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        onToast(data.error || "The product could not be updated.", "error");
        return;
      }
      onToast(product.archived ? "Product restored." : "Product archived.");
      await onChanged();
    } catch {
      onToast("Network error while updating the product.", "error");
    } finally {
      setRowBusyId(null);
    }
  };

  const submitLink = async () => {
    setLinkError("");
    if (!linkDraft.productId) {
      setLinkError("Select the product this link sells.");
      return;
    }
    const unitPriceMinor = minorFromDecimal(linkDraft.price);
    if (unitPriceMinor === null || unitPriceMinor <= 0) {
      setLinkError("Link price must be a positive LKR amount.");
      return;
    }
    const deliveryFeeMinor = minorFromDecimal(linkDraft.deliveryFee || "0");
    if (deliveryFeeMinor === null) {
      setLinkError("Delivery fee must be zero or a positive LKR amount.");
      return;
    }
    const quantity = Number(linkDraft.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > LIMITS.quantity) {
      setLinkError(`Quantity must be between 1 and ${LIMITS.quantity}.`);
      return;
    }
    let maxUses: number | null = null;
    if (!linkDraft.singleUse && linkDraft.maxUses.trim()) {
      const parsed = Number(linkDraft.maxUses);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > LIMITS.maxUses) {
        setLinkError(`Usage limit must be between 1 and ${LIMITS.maxUses}.`);
        return;
      }
      maxUses = parsed;
    }

    setLinkBusy(true);
    try {
      const res = await fetch("/api/checkout-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: linkDraft.productId,
          unitPriceMinor,
          deliveryFeeMinor,
          quantity,
          singleUse: linkDraft.singleUse,
          maxUses,
          customerLabel: linkDraft.customerLabel.trim() || null,
          note: linkDraft.note.trim() || null,
          expiresAt: linkDraft.expiresAt ? new Date(linkDraft.expiresAt).toISOString() : null,
          active: true
        })
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        link?: CheckoutLinkSummary;
      };
      if (!res.ok || !data.ok || !data.link) {
        setLinkError(data.error || "The checkout link could not be created.");
        return;
      }
      setCreatedLink(data.link);
      setLinkFormOpen(false);
      onToast(
        data.link.singleUse ? "Single-use checkout link created." : "Checkout link created."
      );
      await onChanged();
    } catch {
      setLinkError("Network error while creating the checkout link.");
    } finally {
      setLinkBusy(false);
    }
  };

  const copyLink = async (token: string) => {
    const url = `${window.location.origin}/buy/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      onToast(`Copied ${url} to clipboard.`);
    } catch {
      onToast(`Shareable checkout path: /buy/${token}`);
    }
  };

  const toggleLink = async (link: CheckoutLinkSummary) => {
    setRowBusyId(link.id);
    try {
      const res = await fetch(`/api/checkout-links/${link.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: link.active ? "deactivate" : "activate" })
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        onToast(data.error || "The checkout link could not be updated.", "error");
        return;
      }
      onToast(link.active ? "Checkout link deactivated." : "Checkout link activated.");
      await onChanged();
    } catch {
      onToast("Network error while updating the checkout link.", "error");
    } finally {
      setRowBusyId(null);
    }
  };

  const renderLinkRow = (link: CheckoutLinkSummary) => {
    const status = linkStatus(link);
    const closed = status.label !== "Live";
    return (
      <div className={`link-row ${closed ? "is-inactive" : ""}`} key={link.id} data-link-token={link.token}>
        <div className="link-copy">
          <strong>
            {link.productName}
            {link.customerLabel ? ` · ${link.customerLabel}` : ""}
          </strong>
          <code>/buy/{link.token}</code>
          <span className="link-price">
            {money(link.unitPriceMinor / 100)} × {link.quantity} · delivery{" "}
            {money(link.deliveryFeeMinor / 100)}
          </span>
          <div className="link-meta">
            <span className={`pill ${status.tone}`}>{status.label}</span>
            <span className="pill neutral plain">
              {link.usedCount}
              {link.maxUses !== null ? ` / ${link.maxUses}` : ""} used
            </span>
            <span className="pill neutral plain">
              {link.orderCount} {link.orderCount === 1 ? "order" : "orders"}
            </span>
            {link.singleUse && <span className="pill accent plain">Single-use</span>}
            {link.expiresAt && (
              <span className="pill neutral plain">
                Expires {new Date(link.expiresAt).toLocaleDateString("en-GB")}
              </span>
            )}
          </div>
          {link.note && <span className="cell-sub">{link.note}</span>}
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
            className={`btn ${closed ? "btn-secondary" : "btn-primary"} btn-sm`}
            href={`/buy/${link.token}`}
            target="_blank"
            rel="noreferrer"
            aria-label={`Preview checkout for ${link.productName}`}
          >
            <ExternalLink />
            Preview
          </Link>
          <button
            className="btn btn-ghost btn-sm"
            disabled={rowBusyId === link.id}
            onClick={() => void toggleLink(link)}
            type="button"
          >
            {link.active ? "Deactivate" : "Activate"}
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <PageHeading
        eyebrow="Merchant tools"
        title="Catalog & checkout links"
        description="Create a product once, then send a priced link to a customer on WhatsApp, Instagram or any messenger. The price, delivery fee and quantity are fixed server-side when the buyer confirms."
        meta={[
          { label: "Products", value: String(products.length) },
          { label: "Live links", value: String(liveLinks.length) }
        ]}
      >
        <button
          className="btn btn-secondary"
          onClick={() => openProductForm()}
          aria-expanded={productFormOpen && !editingProduct}
          aria-controls="product-form"
          type="button"
        >
          <Plus />
          New product
        </button>
        <button
          className="btn btn-primary"
          onClick={openLinkForm}
          disabled={sellableProducts.length === 0}
          aria-expanded={linkFormOpen}
          aria-controls="link-form"
          title={
            sellableProducts.length === 0
              ? "Create an active product before creating a checkout link"
              : undefined
          }
          type="button"
        >
          <Link2 />
          New checkout link
        </button>
      </PageHeading>

      {productFormOpen && (
        <section className="panel form-panel" id="product-form" aria-labelledby="product-form-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="product-form-title">
                {editingProduct ? `Edit ${editingProduct.name}` : "New product"}
              </h2>
              <p className="panel-sub">
                Prices are in LKR. Orders already confirmed keep the price they were sold at.
              </p>
            </div>
            <button
              className="icon-btn"
              aria-label="Close product form"
              onClick={closeProductForm}
              type="button"
            >
              <X />
            </button>
          </div>
          <div className="panel-body">
            <div className="form-grid">
              <div className="field">
                <label htmlFor="product-name">Product name</label>
                <input
                  id="product-name"
                  name="productName"
                  data-testid="product-name"
                  value={productDraft.name}
                  maxLength={LIMITS.productName}
                  placeholder="e.g. Handloom cotton shirt"
                  onChange={(event) =>
                    setProductDraft((draft) => ({ ...draft, name: event.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="product-sku">SKU (optional)</label>
                <input
                  id="product-sku"
                  name="productSku"
                  data-testid="product-sku"
                  value={productDraft.sku}
                  maxLength={LIMITS.productSku}
                  placeholder="e.g. SHIRT-001"
                  onChange={(event) =>
                    setProductDraft((draft) => ({ ...draft, sku: event.target.value }))
                  }
                />
              </div>
              <div className="field full">
                <label htmlFor="product-description">Description</label>
                <textarea
                  id="product-description"
                  name="productDescription"
                  data-testid="product-description"
                  rows={2}
                  maxLength={LIMITS.productDescription}
                  value={productDraft.description}
                  placeholder="What the buyer receives, fabric, size notes…"
                  onChange={(event) =>
                    setProductDraft((draft) => ({ ...draft, description: event.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="product-price">Unit price (LKR)</label>
                <input
                  id="product-price"
                  name="productPrice"
                  data-testid="product-price"
                  inputMode="decimal"
                  value={productDraft.price}
                  placeholder="e.g. 2450.00"
                  onChange={(event) =>
                    setProductDraft((draft) => ({ ...draft, price: event.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="product-stock">Sellable stock</label>
                <input
                  id="product-stock"
                  name="productStock"
                  data-testid="product-stock"
                  type="number"
                  min={0}
                  max={LIMITS.productStock}
                  step={1}
                  value={productDraft.stock}
                  onChange={(event) =>
                    setProductDraft((draft) => ({ ...draft, stock: event.target.value }))
                  }
                />
              </div>
              <div className="field full">
                <label htmlFor="product-image">Image URL (optional)</label>
                <input
                  id="product-image"
                  name="productImage"
                  value={productDraft.imageUrl}
                  maxLength={LIMITS.imageUrl}
                  placeholder="https://… or /images/item.jpg"
                  onChange={(event) =>
                    setProductDraft((draft) => ({ ...draft, imageUrl: event.target.value }))
                  }
                />
              </div>
              <label className="check-field" htmlFor="product-active">
                <input
                  id="product-active"
                  type="checkbox"
                  checked={productDraft.active}
                  onChange={(event) =>
                    setProductDraft((draft) => ({ ...draft, active: event.target.checked }))
                  }
                />
                Available for new checkout links
              </label>
              {productError && (
                <div className="notice danger full" role="alert">
                  <span>{productError}</span>
                </div>
              )}
              <div className="form-actions">
                <button className="btn btn-secondary" onClick={closeProductForm} type="button">
                  Cancel
                </button>
                <button
                  className="btn btn-primary"
                  data-testid="product-submit"
                  disabled={productBusy}
                  onClick={() => void submitProduct()}
                  type="button"
                >
                  {productBusy ? "Saving…" : editingProduct ? "Save product" : "Create product"}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {linkFormOpen && (
        <section className="panel form-panel" id="link-form" aria-labelledby="link-form-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="link-form-title">
                New checkout link
              </h2>
              <p className="panel-sub">
                A single-use or named link fixes the quantity. A reusable link lets the buyer
                choose up to the usage and stock limits.
              </p>
            </div>
            <button
              className="icon-btn"
              aria-label="Close checkout link form"
              onClick={() => setLinkFormOpen(false)}
              type="button"
            >
              <X />
            </button>
          </div>
          <div className="panel-body">
            <div className="form-grid">
              <div className="field full">
                <label htmlFor="link-product">Product</label>
                <select
                  id="link-product"
                  name="linkProduct"
                  data-testid="link-product"
                  value={linkDraft.productId}
                  onChange={(event) => {
                    const product = sellableProducts.find(
                      (entry) => entry.id === event.target.value
                    );
                    setLinkDraft((draft) => ({
                      ...draft,
                      productId: event.target.value,
                      price: product ? decimalFromMinor(product.unitPriceMinor) : draft.price
                    }));
                  }}
                >
                  {sellableProducts.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}
                      {product.sku ? ` · ${product.sku}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="link-price">Link price (LKR)</label>
                <input
                  id="link-price"
                  name="linkPrice"
                  data-testid="link-price"
                  inputMode="decimal"
                  value={linkDraft.price}
                  onChange={(event) =>
                    setLinkDraft((draft) => ({ ...draft, price: event.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="link-delivery">Delivery fee (LKR)</label>
                <input
                  id="link-delivery"
                  name="linkDelivery"
                  data-testid="link-delivery"
                  inputMode="decimal"
                  value={linkDraft.deliveryFee}
                  onChange={(event) =>
                    setLinkDraft((draft) => ({ ...draft, deliveryFee: event.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="link-quantity">Quantity</label>
                <input
                  id="link-quantity"
                  name="linkQuantity"
                  data-testid="link-quantity"
                  type="number"
                  min={1}
                  max={LIMITS.quantity}
                  step={1}
                  value={linkDraft.quantity}
                  onChange={(event) =>
                    setLinkDraft((draft) => ({ ...draft, quantity: event.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="link-max-uses">Usage limit (optional)</label>
                <input
                  id="link-max-uses"
                  name="linkMaxUses"
                  data-testid="link-max-uses"
                  type="number"
                  min={1}
                  max={LIMITS.maxUses}
                  step={1}
                  disabled={linkDraft.singleUse}
                  placeholder="Unlimited"
                  value={linkDraft.maxUses}
                  onChange={(event) =>
                    setLinkDraft((draft) => ({ ...draft, maxUses: event.target.value }))
                  }
                />
              </div>
              <label className="check-field" htmlFor="link-single-use">
                <input
                  id="link-single-use"
                  data-testid="link-single-use"
                  type="checkbox"
                  checked={linkDraft.singleUse}
                  onChange={(event) =>
                    setLinkDraft((draft) => ({
                      ...draft,
                      singleUse: event.target.checked,
                      maxUses: event.target.checked ? "" : draft.maxUses
                    }))
                  }
                />
                Single use (personal link)
              </label>
              <div className="field">
                <label htmlFor="link-expiry">Expires (optional)</label>
                <input
                  id="link-expiry"
                  name="linkExpiry"
                  type="datetime-local"
                  value={linkDraft.expiresAt}
                  onChange={(event) =>
                    setLinkDraft((draft) => ({ ...draft, expiresAt: event.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="link-customer">Customer label (optional)</label>
                <input
                  id="link-customer"
                  name="linkCustomer"
                  data-testid="link-customer"
                  maxLength={LIMITS.customerLabel}
                  placeholder="e.g. Nadeesha on WhatsApp"
                  value={linkDraft.customerLabel}
                  onChange={(event) =>
                    setLinkDraft((draft) => ({ ...draft, customerLabel: event.target.value }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="link-note">Internal note (optional)</label>
                <input
                  id="link-note"
                  name="linkNote"
                  maxLength={LIMITS.note}
                  placeholder="What was agreed with this customer"
                  value={linkDraft.note}
                  onChange={(event) =>
                    setLinkDraft((draft) => ({ ...draft, note: event.target.value }))
                  }
                />
              </div>
              {linkError && (
                <div className="notice danger full" role="alert">
                  <span>{linkError}</span>
                </div>
              )}
              <div className="form-actions">
                <button
                  className="btn btn-secondary"
                  onClick={() => setLinkFormOpen(false)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="btn btn-primary"
                  data-testid="link-submit"
                  disabled={linkBusy}
                  onClick={() => void submitLink()}
                  type="button"
                >
                  {linkBusy ? "Creating…" : "Create link"}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {createdLink && (
        <section className="panel created-link" aria-label="Created checkout link">
          <div className="panel-body">
            <div>
              <strong style={{ fontSize: 12.5 }}>Link ready to share</strong>
              <p className="cell-sub">
                {createdLink.productName} · {money(createdLink.unitPriceMinor / 100)} ×{" "}
                {createdLink.quantity} · delivery {money(createdLink.deliveryFeeMinor / 100)}
              </p>
            </div>
            <code>{`${typeof window !== "undefined" ? window.location.origin : ""}/buy/${createdLink.token}`}</code>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => void copyLink(createdLink.token)}
              type="button"
            >
              <Copy />
              Copy link
            </button>
            <Link
              className="btn btn-secondary btn-sm"
              href={`/buy/${createdLink.token}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink />
              Open
            </Link>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setCreatedLink(null)}
              type="button"
              aria-label="Dismiss created link"
            >
              <X />
            </button>
          </div>
        </section>
      )}

      <div className="catalog-grid">
        <section className="panel" aria-labelledby="products-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="products-title">
                Products
              </h2>
              <p className="panel-sub">
                Sellable stock is what a new checkout can reserve; archived products keep their
                order history.
              </p>
            </div>
            <span className="pill neutral plain">{products.length} items</span>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">SKU / stock</th>
                  <th scope="col" className="num">
                    Unit price
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.id} data-product-name={product.name}>
                    <td>
                      <span className="cell-main" style={{ fontVariantNumeric: "normal" }}>
                        {product.name}
                      </span>
                      <span className="cell-sub">{product.description || "No description"}</span>
                    </td>
                    <td>
                      <span className="cell-main mono" style={{ fontSize: 11 }}>
                        {product.sku ?? "No SKU"}
                      </span>
                      <span className="cell-sub">
                        {product.stockQuantity} sellable · {product.reservedQuantity} reserved
                      </span>
                    </td>
                    <td className="num nowrap">{money(product.unitPriceMinor / 100)}</td>
                    <td>
                      <span
                        className={`pill ${product.archived ? "neutral" : product.active ? "ok" : "warn"
                          }`}
                      >
                        {product.archived
                          ? "Archived"
                          : product.active
                            ? "Active"
                            : "Inactive"}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => openProductForm(product)}
                          type="button"
                          aria-label={`Edit ${product.name}`}
                        >
                          <Pencil />
                          Edit
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          disabled={rowBusyId === product.id}
                          onClick={() => void toggleArchive(product)}
                          type="button"
                          aria-label={`${product.archived ? "Restore" : "Archive"} ${product.name}`}
                        >
                          {product.archived ? <RotateCcw /> : <Archive />}
                          {product.archived ? "Restore" : "Archive"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {products.length === 0 && (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty">
                        No products yet. Create the first product, then generate a checkout link.
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="panel-foot">
            <span>Prices are stored in integer cents.</span>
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
                  {liveLinks.length} live · confirmed orders are counted per link
                </p>
              </div>
              <Link2 size={15} color="var(--accent)" aria-hidden="true" />
            </div>
            <div className="link-list">
              {liveLinks.map(renderLinkRow)}
              {liveLinks.length === 0 && (
                <div className="empty">No live checkout links. Create one to start selling.</div>
              )}
            </div>
          </section>

          <section className="panel" aria-labelledby="inactive-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="inactive-title">
                  Expired, exhausted & inactive
                </h2>
                <p className="panel-sub">Closed links cannot create new orders</p>
              </div>
            </div>
            <div className="link-list">
              {closedLinks.length === 0 ? (
                <div className="empty">No closed checkout links.</div>
              ) : (
                closedLinks.map(renderLinkRow)
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
