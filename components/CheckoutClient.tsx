"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  Loader2,
  LockKeyhole,
  ShieldCheck,
  ShoppingBag
} from "lucide-react";
import { money } from "@/lib/format";

export interface CheckoutLinkProps {
  token: string;
  storeName: string;
  productName: string;
  productDescription: string;
  unitPriceMinor: number;
  deliveryFeeMinor: number;
  /** Quantity the merchant configured on this link. */
  quantity: number;
  /** A personal or single-use link fixes the quantity. */
  fixedQuantity: boolean;
  maxQuantity: number;
  customerLabel: string | null;
}

interface ConfirmedOrder {
  id: string;
  total: number;
  buyer: string;
  phone: string;
  store: string;
  item: string;
  quantity: number;
  unitPrice: number;
  deliveryFee: number;
}

const DISTRICTS = [
  "Colombo",
  "Gampaha",
  "Kandy",
  "Galle",
  "Kurunegala",
  "Kalutara",
  "Matara"
];

export function CheckoutClient({
  link,
  errorStatus
}: {
  link: CheckoutLinkProps | null;
  errorStatus?: { code: number; message: string } | null;
}) {
  const [submitted, setSubmitted] = useState(false);
  const [step, setStep] = useState<"details" | "otp">("details");

  const [quantity, setQuantity] = useState(link?.quantity ?? 1);
  const [recipientName, setRecipientName] = useState("Nadeesha Perera");
  const [phone, setPhone] = useState("+94 77 234 8891");
  const [addressLine1, setAddressLine1] = useState("No. 18, Flower Road");
  const [city, setCity] = useState("Colombo 05");
  const [district, setDistrict] = useState("Colombo");
  const [otp, setOtp] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [confirmedOrder, setConfirmedOrder] = useState<ConfirmedOrder | null>(null);
  // One retry key per checkout attempt. A lost response is replayed by the
  // server instead of creating a second order.
  const requestKeyRef = useRef<string | null>(null);

  if (!link || errorStatus) {
    return (
      <main className="public-shell">
        <nav className="public-nav" aria-label="Checkout">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              C
            </div>
            <span className="brand-name">
              COD <em>Master</em>
            </span>
          </div>
          <Link className="btn btn-ghost btn-sm" href="/">
            <ArrowLeft />
            <span>Preview dashboard</span>
          </Link>
        </nav>
        <div className="public-main">
          <div className="not-found">
            <div className="not-found-icon">
              <AlertCircle size={21} aria-hidden="true" />
            </div>
            <p className="eyebrow" style={{ justifyContent: "center" }}>
              {errorStatus?.code === 410 ? "Link expired or inactive" : "Link unavailable"}
            </p>
            <h1>
              {errorStatus?.code === 410
                ? "This checkout link has expired"
                : "Checkout link not found"}
            </h1>
            <p>{errorStatus?.message || "Please request an updated checkout link from the merchant."}</p>
            <div className="not-found-actions">
              <Link className="btn btn-primary" href="/buy/demo">
                Open active demo link
              </Link>
              <Link className="btn btn-secondary" href="/">
                Preview dashboard
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const unitLkr = link.unitPriceMinor / 100;
  const deliveryLkr = link.deliveryFeeMinor / 100;
  const subtotalLkr = unitLkr * quantity;
  const totalLkr = subtotalLkr + deliveryLkr;

  const handleProceedToOtp = () => {
    setError("");
    if (!recipientName.trim() || !phone.trim() || !addressLine1.trim() || !city.trim()) {
      setError("Recipient name, mobile, street address, and city are required.");
      return;
    }
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
      setError("Enter a valid mobile number (7 to 15 digits).");
      return;
    }
    setStep("otp");
  };

  const handleConfirmOrder = async () => {
    setError("");

    if (!/^\d{6}$/.test(otp.trim())) {
      setError("Enter the 6-digit verification code.");
      return;
    }

    if (!requestKeyRef.current) {
      const suffix =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      requestKeyRef.current = `checkout-${suffix}`;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": requestKeyRef.current
        },
        body: JSON.stringify({
          token: link.token,
          quantity,
          buyerName: recipientName.trim(),
          buyerPhone: phone.trim(),
          verificationCode: otp.trim(),
          address: {
            line1: addressLine1.trim(),
            city: city.trim(),
            district: district.trim()
          }
        }),
        signal: AbortSignal.timeout(20000)
      });

      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        order?: ConfirmedOrder;
      };

      if (!response.ok || !data.ok || !data.order) {
        throw new Error(data.error || "Failed to create order");
      }

      setConfirmedOrder(data.order);
      setSubmitted(true);
    } catch (err: unknown) {
      console.error("Order submission failed:", err);
      setError(err instanceof Error ? err.message : "Failed to place order in database.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted && confirmedOrder) {
    const firstName = confirmedOrder.buyer.split(" ")[0] || "Buyer";

    return (
      <main className="public-shell">
        <nav className="public-nav" aria-label="Checkout">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              C
            </div>
            <span className="brand-name">
              COD <em>Master</em>
            </span>
          </div>
          <Link className="btn btn-ghost btn-sm" href="/">
            <span>Back to preview</span>
          </Link>
        </nav>
        <div className="public-main">
          <div className="receipt">
            <div className="receipt-head">
              <div className="receipt-mark">
                <CheckCircle2 aria-hidden="true" />
              </div>
              <p className="eyebrow">Order confirmed</p>
              <h1>Thanks, {firstName}</h1>
              <p>
                Your order <strong>{confirmedOrder.id}</strong> is confirmed with{" "}
                {confirmedOrder.store}. We saved the exact item, address and LKR amount you
                approved.
              </p>
            </div>
            <div className="receipt-body">
              <div className="line">
                <span>
                  {confirmedOrder.item} × {confirmedOrder.quantity}
                </span>
                <strong>{money(confirmedOrder.unitPrice * confirmedOrder.quantity)}</strong>
              </div>
              <div className="line">
                <span>Delivery fee</span>
                <strong>{money(confirmedOrder.deliveryFee)}</strong>
              </div>
            </div>
            <div className="total">
              <span>Total payable on delivery</span>
              <strong>{money(confirmedOrder.total)}</strong>
            </div>
            <div className="receipt-foot">
              <Link className="btn btn-primary btn-block" href="/">
                Open dashboard to see this order
                <ArrowUpRight />
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="public-shell">
      <nav className="public-nav" aria-label="Checkout">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            C
          </div>
          <span className="brand-name">
            COD <em>Master</em>
          </span>
        </div>
        <Link className="btn btn-ghost btn-sm" href="/">
          <ArrowLeft />
          <span>Preview dashboard</span>
        </Link>
      </nav>

      <div className="public-main">
        <header className="store-band">
          <div>
            <p className="eyebrow">Verified store link</p>
            <h1>{link.storeName}</h1>
            <p>
              Thoughtful everyday products, confirmed clearly and delivered with a traceable COD
              timeline.
            </p>
          </div>
          <div className="store-band-meta">
            <span className="verified">
              <ShieldCheck aria-hidden="true" />
              Verified seller profile
            </span>
            <span className="token-line">/buy/{link.token}</span>
          </div>
        </header>

        <div className="checkout-grid">
          <div className="checkout-main">
            <section className="checkout-panel" aria-labelledby="product-title">
              <div className="checkout-panel-head">
                <h2 id="product-title">Item</h2>
                <span>List price · set by the store</span>
              </div>
              <div className="checkout-panel-body">
                {link.customerLabel && (
                  <div className="notice info" style={{ marginBottom: 14 }}>
                    <ShieldCheck />
                    <span>
                      Personal link prepared for <strong>{link.customerLabel}</strong>. The item and
                      quantity on this link are fixed.
                    </span>
                  </div>
                )}
                <div className="product-row">
                  <div className="product-art" aria-hidden="true">
                    <ShoppingBag />
                  </div>
                  <div className="product-copy">
                    <h3>{link.productName}</h3>
                    <p>{link.productDescription}</p>
                    <strong>{money(unitLkr)}</strong>
                  </div>
                  <div className="field qty-field">
                    <label htmlFor="checkout-qty">Qty</label>
                    {link.fixedQuantity ? (
                      <input
                        id="checkout-qty"
                        name="quantity"
                        value={link.quantity}
                        readOnly
                        aria-readonly="true"
                      />
                    ) : (
                      <select
                        id="checkout-qty"
                        name="quantity"
                        value={quantity}
                        onChange={(event) => setQuantity(Number(event.target.value))}
                      >
                        {Array.from({ length: link.maxQuantity }, (_, index) => index + 1).map((q) => (
                          <option key={q} value={q}>
                            {q}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {step === "details" ? (
              <section className="checkout-panel" aria-labelledby="delivery-title">
                <div className="checkout-panel-head">
                  <div className="step-head" style={{ marginBottom: 0 }}>
                    <span className="step-index" aria-hidden="true">
                      1
                    </span>
                    <h2 id="delivery-title">Delivery details</h2>
                  </div>
                  <span>Used for this order only</span>
                </div>
                <div className="checkout-panel-body">
                  {error && (
                    <div className="notice danger" style={{ marginBottom: 14 }} role="alert">
                      <AlertCircle />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="checkout-recipient">Recipient name</label>
                      <input
                        id="checkout-recipient"
                        name="recipientName"
                        value={recipientName}
                        onChange={(event) => setRecipientName(event.target.value)}
                        placeholder="Full name"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="checkout-phone">Verified mobile</label>
                      <input
                        id="checkout-phone"
                        name="phone"
                        inputMode="tel"
                        value={phone}
                        onChange={(event) => setPhone(event.target.value)}
                        placeholder="+94 7X XXX XXXX"
                      />
                    </div>
                    <div className="field full">
                      <label htmlFor="checkout-line1">Street address (line 1)</label>
                      <input
                        id="checkout-line1"
                        name="addressLine1"
                        value={addressLine1}
                        onChange={(event) => setAddressLine1(event.target.value)}
                        placeholder="House number and street"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="checkout-city">City</label>
                      <input
                        id="checkout-city"
                        name="city"
                        value={city}
                        onChange={(event) => setCity(event.target.value)}
                        placeholder="e.g. Colombo 05"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="checkout-district">District</label>
                      <select
                        id="checkout-district"
                        name="district"
                        value={district}
                        onChange={(event) => setDistrict(event.target.value)}
                      >
                        {DISTRICTS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="notice" style={{ marginTop: 16 }}>
                    <LockKeyhole />
                    <span>
                      You will confirm this exact item, address and LKR amount with a one-time phone
                      verification. Your saved addresses are not changed.
                    </span>
                  </div>

                  <button
                    className="btn btn-primary btn-block"
                    style={{ marginTop: 16 }}
                    onClick={handleProceedToOtp}
                    type="button"
                  >
                    Continue to phone verification
                  </button>
                </div>
              </section>
            ) : (
              <section className="checkout-panel" aria-labelledby="otp-title">
                <div className="checkout-panel-head">
                  <div className="step-head" style={{ marginBottom: 0 }}>
                    <span className="step-index" aria-hidden="true">
                      2
                    </span>
                    <h2 id="otp-title">Phone verification</h2>
                  </div>
                  <span>{phone}</span>
                </div>
                <div className="checkout-panel-body">
                  <p className="muted" style={{ fontSize: 12, lineHeight: 1.65 }}>
                    Enter the 6-digit code sent to {phone}. The demo evaluator code is{" "}
                    <strong>123456</strong>.
                  </p>

                  {error && (
                    <div className="notice danger" style={{ marginTop: 14 }} role="alert">
                      <AlertCircle />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="field" style={{ marginTop: 16 }}>
                    <label htmlFor="checkout-otp">6-digit code</label>
                    <input
                      id="checkout-otp"
                      name="otp"
                      className="code-input"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder="••••••"
                      value={otp}
                      onChange={(event) => setOtp(event.target.value)}
                      autoFocus
                    />
                  </div>

                  <button
                    className="btn btn-primary btn-block"
                    style={{ marginTop: 16 }}
                    onClick={() => void handleConfirmOrder()}
                    disabled={isSubmitting}
                    type="button"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 size={15} className="spin" />
                        Confirming your order…
                      </>
                    ) : (
                      "Confirm order"
                    )}
                  </button>

                  <button
                    className="btn btn-secondary btn-block"
                    style={{ marginTop: 8 }}
                    onClick={() => {
                      setError("");
                      setStep("details");
                    }}
                    disabled={isSubmitting}
                    type="button"
                  >
                    Back to order details
                  </button>
                  <p className="demo-note" style={{ marginTop: 14 }}>
                    <LockKeyhole />
                    In a hosted environment the code is supplied by the approved SMS provider. No
                    message is sent in demo mode.
                  </p>
                </div>
              </section>
            )}
          </div>

          <aside className="summary" aria-labelledby="summary-title">
            <div className="summary-head">
              <h2 id="summary-title">Order summary</h2>
            </div>
            <div className="summary-lines">
              <div className="line">
                <span>
                  {link.productName} × {quantity}
                </span>
                <strong>{money(subtotalLkr)}</strong>
              </div>
              <div className="line">
                <span>Delivery · {district}</span>
                <strong>{money(deliveryLkr)}</strong>
              </div>
              <div className="line">
                <span>Payment</span>
                <strong>Cash on delivery</strong>
              </div>
            </div>
            <div className="total">
              <span>Total payable</span>
              <strong>{money(totalLkr)}</strong>
            </div>
            <p className="pay-note">
              <Banknote aria-hidden="true" />
              <span>
                Pay the courier on delivery. The amount is fixed when you confirm and cannot change
                afterwards.
              </span>
            </p>
          </aside>
        </div>
      </div>
    </main>
  );
}