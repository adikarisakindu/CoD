"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  LockKeyhole,
  MapPin,
  Phone,
  ShieldCheck,
  ShoppingBag
} from "lucide-react";
import { currency } from "@/lib/demo";

export interface CheckoutLinkProps {
  token: string;
  storeName: string;
  productName: string;
  productDescription: string;
  unitPriceMinor: number;
  deliveryFeeMinor: number;
}

interface ConfirmedOrder {
  id: string;
  total: number;
  buyer: string;
  phone: string;
  store: string;
  item: string;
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

  const [quantity, setQuantity] = useState(1);
  const [recipientName, setRecipientName] = useState("Nadeesha Perera");
  const [phone, setPhone] = useState("+94 77 234 8891");
  const [addressLine1, setAddressLine1] = useState("No. 18, Flower Road");
  const [city, setCity] = useState("Colombo 05");
  const [district, setDistrict] = useState("Colombo");
  const [otp, setOtp] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [confirmedOrder, setConfirmedOrder] = useState<ConfirmedOrder | null>(null);

  if (!link || errorStatus) {
    return (
      <main className="public-page">
        <div className="public-nav">
          <div className="brand" style={{ padding: 0 }}>
            <div className="brand-mark">C</div>
            <strong>COD Master</strong>
          </div>
          <Link className="btn btn-secondary" href="/">
            <ArrowLeft />
            Preview dashboard
          </Link>
        </div>
        <div className="checkout" style={{ maxWidth: 620, margin: "60px auto", textAlign: "center" }}>
          <AlertCircle size={48} color="#c24148" />
          <p className="eyebrow" style={{ marginTop: 18 }}>
            {errorStatus?.code === 410 ? "Link expired or inactive" : "Link unavailable"}
          </p>
          <h1 style={{ margin: "0 0 10px" }}>
            {errorStatus?.code === 410 ? "This checkout link has expired" : "Checkout link not found"}
          </h1>
          <p className="muted" style={{ lineHeight: 1.7 }}>
            {errorStatus?.message || "Please request an updated checkout link from the merchant."}
          </p>
          <Link className="btn btn-primary" href="/buy/demo" style={{ marginTop: 14 }}>
            Open active demo link
          </Link>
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
    setStep("otp");
  };

  const handleConfirmOrder = async () => {
    setError("");

    if (!otp.trim()) {
      setError("Please enter the 6-digit verification code.");
      return;
    }

    if (otp.trim() !== "123456") {
      setError("Invalid code. In demo mode, enter 123456.");
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: link.token,
          quantity,
          buyerName: recipientName.trim(),
          buyerPhone: phone.trim(),
          address: {
            line1: addressLine1.trim(),
            city: city.trim(),
            district: district.trim()
          }
        })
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
      <main className="public-page">
        <div className="public-nav">
          <strong>COD Master</strong>
          <Link href="/">Back to preview</Link>
        </div>
        <div className="checkout" style={{ maxWidth: 620, margin: "70px auto", textAlign: "center" }}>
          <CheckCircle2 size={54} color="#0e9f6e" />
          <p className="eyebrow" style={{ marginTop: 22 }}>Order confirmed</p>
          <h1 style={{ margin: 0 }}>Thanks, {firstName}</h1>
          <p className="muted" style={{ lineHeight: 1.7 }}>
            Your order <strong>{confirmedOrder.id}</strong> is confirmed in PostgreSQL! We saved the exact item, address, and LKR amount you approved.
          </p>
          <div className="order-total">
            <div className="stat-line">
              <span>{confirmedOrder.item} × {quantity}</span>
              <strong>{currency(subtotalLkr)}</strong>
            </div>
            <div className="stat-line">
              <span>Delivery fee</span>
              <strong>{currency(confirmedOrder.deliveryFee)}</strong>
            </div>
            <div className="stat-line">
              <span>Total COD</span>
              <strong>{currency(confirmedOrder.total)}</strong>
            </div>
          </div>
          <Link className="btn btn-primary" href="/" style={{ marginTop: 10 }}>
            Open dashboard to see this order
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="public-page">
      <div className="public-nav">
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-mark">C</div>
          <strong>COD Master</strong>
        </div>
        <Link className="btn btn-secondary" href="/">
          <ArrowLeft />
          Preview dashboard
        </Link>
      </div>

      <div className="store-hero">
        <p className="eyebrow" style={{ color: "#bfcaff" }}>Verified store link · {link.token}</p>
        <h1>{link.storeName}</h1>
        <p>Thoughtful everyday products, confirmed clearly and delivered with a traceable COD timeline.</p>
        <span className="badge" style={{ background: "rgba(255,255,255,.15)", color: "white" }}>
          <ShieldCheck size={12} /> Verified seller profile
        </span>
      </div>

      {step === "details" ? (
        <div className="checkout">
          <h2>Confirm your order</h2>

          {error && (
            <div className="notice" style={{ background: "#fdf2f2", borderColor: "#f8b4b4", color: "#9b1c1c", marginBottom: 14 }}>
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <div className="product-card">
            <div className="product-art">
              <ShoppingBag />
            </div>
            <div style={{ flex: 1 }}>
              <h3>{link.productName}</h3>
              <p>{link.productDescription}</p>
              <strong>{currency(unitLkr)}</strong>
            </div>
            <div className="field" style={{ width: 92 }}>
              <label htmlFor="checkout-qty">Qty</label>
              <select
                id="checkout-qty"
                className="select"
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5].map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="order-total">
            <div className="stat-line">
              <span>Item subtotal</span>
              <strong>{currency(subtotalLkr)}</strong>
            </div>
            <div className="stat-line">
              <span>Delivery · {district}</span>
              <strong>{currency(deliveryLkr)}</strong>
            </div>
            <div className="stat-line">
              <span>Total payable by COD</span>
              <strong>{currency(totalLkr)}</strong>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="checkout-recipient">Recipient name</label>
              <input
                id="checkout-recipient"
                name="recipientName"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="Full name"
              />
            </div>
            <div className="field">
              <label htmlFor="checkout-phone">Verified mobile</label>
              <div style={{ position: "relative" }}>
                <Phone size={15} style={{ left: 11, position: "absolute", top: 11 }} />
                <input
                  id="checkout-phone"
                  name="phone"
                  style={{ paddingLeft: 34 }}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+94 7X XXX XXXX"
                />
              </div>
            </div>
            <div className="field full">
              <label htmlFor="checkout-line1">Street address (line 1)</label>
              <div style={{ position: "relative" }}>
                <MapPin size={15} style={{ left: 11, position: "absolute", top: 11 }} />
                <input
                  id="checkout-line1"
                  name="addressLine1"
                  style={{ paddingLeft: 34 }}
                  value={addressLine1}
                  onChange={(e) => setAddressLine1(e.target.value)}
                  placeholder="House number and street"
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="checkout-city">City</label>
              <input
                id="checkout-city"
                name="city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Colombo 05"
              />
            </div>
            <div className="field">
              <label htmlFor="checkout-district">District</label>
              <select
                id="checkout-district"
                name="district"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
              >
                {DISTRICTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="notice" style={{ marginTop: 18 }}>
            <LockKeyhole />
            You will confirm this exact item, address and LKR amount with a one-time phone verification. Your saved addresses are not changed.
          </div>

          <button
            className="btn btn-primary"
            style={{ marginTop: 20, width: "100%" }}
            onClick={handleProceedToOtp}
          >
            Continue to phone verification
          </button>
        </div>
      ) : (
        <div className="checkout" style={{ maxWidth: 590, margin: "20px auto" }}>
          <p className="eyebrow">One-time verification</p>
          <h2>Check your phone</h2>
          <p className="muted">
            Demo mode: enter the evaluator code <strong>123456</strong>. In a hosted environment this is supplied by the approved SMS provider.
          </p>

          {error && (
            <div className="notice" style={{ background: "#fdf2f2", borderColor: "#f8b4b4", color: "#9b1c1c", marginBottom: 14 }}>
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <div className="field">
            <label htmlFor="checkout-otp">6-digit code</label>
            <input
              id="checkout-otp"
              name="otp"
              inputMode="numeric"
              placeholder="123456"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              autoFocus
            />
          </div>

          <button
            className="btn btn-primary"
            style={{ marginTop: 18, width: "100%" }}
            onClick={handleConfirmOrder}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={16} className="spin" style={{ marginRight: 8 }} />
                Saving order to PostgreSQL...
              </>
            ) : (
              "Confirm order"
            )}
          </button>

          <button
            className="btn btn-secondary"
            style={{ marginTop: 9, width: "100%" }}
            onClick={() => {
              setError("");
              setStep("details");
            }}
            disabled={isSubmitting}
          >
            Back to order details
          </button>
        </div>
      )}
    </main>
  );
}
