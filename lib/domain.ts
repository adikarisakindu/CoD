export type Role = "merchant" | "buyer" | "finance" | "admin";
export type OrderState =
  | "CONFIRMED"
  | "APPROVED"
  | "DISPATCHED"
  | "ATTEMPT_FAILED"
  | "DELIVERED"
  | "RETURNED";
export type CaseState = "AWAITING_BUYER" | "REVIEW" | "APPEALED" | "RESOLVED";
export type CaseCategory =
  | "UNKNOWN"
  | "BUYER_RELATED"
  | "SELLER_RELATED"
  | "COURIER_RELATED"
  | "SHARED";
export type PayoutStatus = "MATCHED" | "SHORT" | "UNMATCHED" | "DUPLICATE";

export type DemoUser = {
  id: string;
  name: string;
  initials: string;
  role: Role;
  email: string;
  description: string;
  store?: string;
};

export type OrderAddress = {
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  city: string;
  district: string;
  postalCode?: string | null;
};

export type Order = {
  id: string;
  dbId?: string;
  buyer: string;
  phone: string;
  total: number;
  currency?: string;
  state: OrderState;
  item: string;
  courier?: string | null;
  waybill?: string | null;
  updated: string;
  created?: string;
  attention?: string;
  version?: number;
  address?: OrderAddress;
};

export type Case = {
  id: string;
  orderId: string;
  buyer: string;
  subject: string;
  state: CaseState;
  category: CaseCategory;
  remark: string;
  confidence?: number | null;
  prediction?: string | null;
  evidence: number;
  reviewerNote?: string | null;
  decidedAt?: string | null;
  version?: number;
};

export type Payout = {
  id: string;
  waybill: string;
  payoutRef: string;
  orderRef?: string | null;
  gross: number;
  deduction: number;
  net: number;
  expected: number;
  status: PayoutStatus;
};

export type ProductSummary = {
  id: string;
  name: string;
  description: string;
  unitPriceMinor: number;
  active: boolean;
};

export type CheckoutLinkSummary = {
  id: string;
  token: string;
  storeName: string;
  storeSlug: string;
  productName: string;
  productDescription: string;
  unitPriceMinor: number;
  deliveryFeeMinor: number;
  active: boolean;
  expiresAt: string | null;
  expired: boolean;
};

export type OrderLineToTotal = {
  unitPriceMinor: number;
  quantity: number;
};

export function calculateOrderTotalsMinor(
  items: OrderLineToTotal[],
  deliveryFeeMinor: number
): {
  itemsTotalMinor: string;
  deliveryFeeMinor: string;
  totalMinor: string;
  totalLkr: number;
} {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("At least one order item is required.");
  }
  if (!Number.isInteger(deliveryFeeMinor) || deliveryFeeMinor < 0) {
    throw new Error("Delivery fee must be a non-negative integer in minor units.");
  }

  let itemsTotal = BigInt(0);
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      throw new Error("Item quantity must be an integer between 1 and 20.");
    }
    if (!Number.isInteger(item.unitPriceMinor) || item.unitPriceMinor < 0) {
      throw new Error("Unit price must be a non-negative integer in minor units.");
    }
    itemsTotal += BigInt(item.quantity) * BigInt(item.unitPriceMinor);
  }

  const deliveryFee = BigInt(deliveryFeeMinor);
  const total = itemsTotal + deliveryFee;

  return {
    itemsTotalMinor: itemsTotal.toString(),
    deliveryFeeMinor: deliveryFee.toString(),
    totalMinor: total.toString(),
    totalLkr: Number(total) / 100
  };
}

export type ValidatedOrderItem = {
  itemName: string;
  quantity: number;
};

export function validateOrderItemsInput(
  items: unknown
): { ok: true; items: ValidatedOrderItem[] } | { ok: false; error: string } {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "At least one item is required in the order." };
  }

  const normalized: ValidatedOrderItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: "Each order item must be a valid object." };
    }
    const item = raw as { itemName?: unknown; quantity?: unknown };
    if (typeof item.itemName !== "string" || item.itemName.trim().length === 0) {
      return { ok: false, error: "Each item must have a non-empty itemName." };
    }
    if (
      typeof item.quantity !== "number" ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 20
    ) {
      return { ok: false, error: "Each item quantity must be an integer between 1 and 20." };
    }
    normalized.push({
      itemName: item.itemName.trim(),
      quantity: item.quantity
    });
  }

  return { ok: true, items: normalized };
}

export type ValidatedCreateOrderPayload = {
  token?: string;
  quantity?: number;
  storeSlug: string;
  buyerName: string;
  buyerPhone: string;
  address: {
    line1: string;
    line2: string | null;
    landmark: string | null;
    city: string;
    district: string;
    postalCode: string | null;
  };
  items?: ValidatedOrderItem[];
};

export function validateCreateOrderPayload(
  body: unknown
): { ok: true; data: ValidatedCreateOrderPayload } | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const raw = body as {
    token?: unknown;
    quantity?: unknown;
    storeSlug?: unknown;
    buyerName?: unknown;
    buyerPhone?: unknown;
    address?: {
      line1?: unknown;
      line2?: unknown;
      landmark?: unknown;
      city?: unknown;
      district?: unknown;
      postalCode?: unknown;
    };
    items?: unknown;
  };

  if (typeof raw.buyerName !== "string" || raw.buyerName.trim().length === 0) {
    return { ok: false, error: "Buyer name and phone number are required." };
  }
  if (typeof raw.buyerPhone !== "string" || raw.buyerPhone.trim().length === 0) {
    return { ok: false, error: "Buyer name and phone number are required." };
  }

  if (
    !raw.address ||
    typeof raw.address !== "object" ||
    typeof raw.address.line1 !== "string" ||
    raw.address.line1.trim().length === 0 ||
    typeof raw.address.city !== "string" ||
    raw.address.city.trim().length === 0
  ) {
    return { ok: false, error: "Delivery address line 1 and city are required." };
  }

  const district =
    typeof raw.address.district === "string" && raw.address.district.trim().length > 0
      ? raw.address.district.trim()
      : "Colombo";

  const baseAddress = {
    line1: raw.address.line1.trim(),
    line2: typeof raw.address.line2 === "string" ? raw.address.line2.trim() || null : null,
    landmark: typeof raw.address.landmark === "string" ? raw.address.landmark.trim() || null : null,
    city: raw.address.city.trim(),
    district,
    postalCode:
      typeof raw.address.postalCode === "string" ? raw.address.postalCode.trim() || null : null
  };

  const storeSlug =
    typeof raw.storeSlug === "string" && raw.storeSlug.trim().length > 0
      ? raw.storeSlug.trim()
      : "kavindu-stores";

  if (typeof raw.token === "string" && raw.token.trim().length > 0) {
    const qty = raw.quantity ?? 1;
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > 20) {
      return { ok: false, error: "Quantity must be an integer between 1 and 20." };
    }
    return {
      ok: true,
      data: {
        token: raw.token.trim(),
        quantity: qty,
        storeSlug,
        buyerName: raw.buyerName.trim(),
        buyerPhone: raw.buyerPhone.trim(),
        address: baseAddress
      }
    };
  }

  const itemsValidation = validateOrderItemsInput(raw.items);
  if (!itemsValidation.ok) {
    return itemsValidation;
  }

  return {
    ok: true,
    data: {
      storeSlug,
      buyerName: raw.buyerName.trim(),
      buyerPhone: raw.buyerPhone.trim(),
      address: baseAddress,
      items: itemsValidation.items
    }
  };
}

export const ALLOWED_ORDER_TRANSITIONS: Record<string, { from: OrderState; to: OrderState }> = {
  approve: { from: "CONFIRMED", to: "APPROVED" },
  reattempt: { from: "ATTEMPT_FAILED", to: "DISPATCHED" }
};

export function resolveOrderTransition(
  currentState: OrderState,
  action: string
): { ok: true; nextState: OrderState } | { ok: false; status: number; error: string } {
  const rule = ALLOWED_ORDER_TRANSITIONS[action];
  if (!rule) {
    return { ok: false, status: 400, error: `Unsupported order action '${action}'.` };
  }
  if (currentState !== rule.from) {
    return {
      ok: false,
      status: 409,
      error: `Cannot '${action}' order from state '${currentState}'; expected '${rule.from}'.`
    };
  }
  return { ok: true, nextState: rule.to };
}

export const ALLOWED_CASE_CATEGORIES: readonly CaseCategory[] = [
  "UNKNOWN",
  "BUYER_RELATED",
  "SELLER_RELATED",
  "COURIER_RELATED",
  "SHARED"
];
