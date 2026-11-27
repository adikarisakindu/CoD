import type { ComplaintCategory, DesiredOutcome, Responsibility, Severity } from "./complaints";
import type { ReviewDirection, ReviewState } from "./reviews";
import type { CategoryAverage, RatingSummary, ReliabilityProfile } from "./trust";
import {
  ALLOWED_ORDER_TRANSITIONS as FULFILMENT_TRANSITIONS,
  ORDER_ACTION_ROLES as FULFILMENT_ACTION_ROLES,
  canPerformOrderAction as canDriveOrderAction,
  resolveOrderTransition as resolveFulfilmentTransition,
  type ActorRole,
  type DisputeState,
  type InventoryState,
  type OrderState as FulfilmentState,
  type PaymentState,
  type ReconciliationState
} from "./fulfillment.ts";

export type { ActionRule, ActorRole, DisputeState, InventoryState, PaymentState, ReconciliationState } from "./fulfillment.ts";
export { ORDER_ACTIONS, availableOrderActions } from "./fulfillment.ts";

export type Role = ActorRole;
export type OrderState = FulfilmentState;
export type CaseState = "OPEN" | "IN_REVIEW" | "APPEALED" | "RESOLVED" | "WITHDRAWN";
export type CaseCategory =
  | "UNKNOWN"
  | "BUYER_RELATED"
  | "SELLER_RELATED"
  | "COURIER_RELATED"
  | "SHARED";
export type PayoutStatus = "MATCHED" | "SHORT" | "OVERPAID" | "UNMATCHED" | "DUPLICATE";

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

export type OrderLine = {
  id?: string;
  itemName: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor?: number;
  /** Snapshot of the sold product, frozen at confirmation. */
  productId?: string | null;
  sku?: string | null;
};

/** One immutable entry in an order's audit history. */
export type OrderEvent = {
  id: string;
  eventType: string;
  actorRole: "merchant" | "buyer" | "finance" | "admin" | "system";
  actorRef: string;
  actorName?: string | null;
  fromState: OrderState | null;
  toState: OrderState | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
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
  courierChargeMinor?: number | null;
  attemptCount?: number;
  updated: string;
  created?: string;
  confirmedAt?: string | null;
  approvedAt?: string | null;
  dispatchedAt?: string | null;
  deliveredAt?: string | null;
  returnedAt?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  rejectionReason?: string | null;
  paymentState?: PaymentState;
  reconciliationState?: ReconciliationState;
  disputeState?: DisputeState;
  inventoryState?: InventoryState;
  attention?: string;
  version?: number;
  store?: string;
  checkoutLinkId?: string | null;
  address?: OrderAddress;
  items?: OrderLine[];
  events?: OrderEvent[];
};

export type Case = {
  id: string;
  orderId: string;
  buyer: string;
  subject: string;
  state: CaseState;
  category: CaseCategory;
  remark: string;
  /** Rule-engine topic token, computed at read time. */
  prediction?: string | null;
  /** Rule-engine confidence between 0 and 1. */
  confidence?: number | null;
  triageLabel?: string | null;
  triageRationale?: string | null;
  triageSignals?: string[];
  triageEngine?: string | null;
  evidence: number;
  reviewerNote?: string | null;
  decidedAt?: string | null;
  version?: number;
};

/** A complaint thread as returned by /api/complaints. */
export type Complaint = {
  id: string;
  orderId: string;
  orderState: OrderState;
  subject: string;
  state: CaseState;
  buyer: string;
  buyerRef: string | null;
  storeName: string;
  reporterRole: "buyer" | "seller" | "system";
  reporterName: string;
  complaintCategory: ComplaintCategory | null;
  desiredOutcome: DesiredOutcome | null;
  severity: Severity;
  remark: string;
  evidenceCount: number;
  messageCount: number;
  responsibility: Responsibility | null;
  resolutionSummary: string | null;
  hasOpenAppeal: boolean;
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string;
  version: number;
  isTest?: boolean;
};

export type ComplaintMessage = {
  id: string;
  authorRole: "buyer" | "seller" | "admin" | "system";
  authorName: string;
  body: string;
  createdAt: string;
  evidence: ComplaintEvidence[];
};

export type ComplaintEvidence = {
  id: string;
  fileName: string;
  contentType: string;
  byteSize: number;
  uploadedByRole: "buyer" | "seller" | "admin" | "system";
  uploadedByName: string;
  createdAt: string;
  url: string;
};

export type ComplaintEvent = {
  id: string;
  eventType: string;
  actorRole: string;
  actorName: string;
  summary: string;
  createdAt: string;
};

export type ComplaintAppeal = {
  id: string;
  appellantRole: "buyer" | "seller";
  appellantName: string;
  reason: string;
  state: "OPEN" | "UPHELD" | "OVERTURNED";
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
};

export type ComplaintDetail = {
  complaint: Complaint;
  messages: ComplaintMessage[];
  evidence: ComplaintEvidence[];
  events: ComplaintEvent[];
  appeals: ComplaintAppeal[];
  assist: {
    engine: string;
    suggestion: {
      category: ComplaintCategory;
      label: string;
      confidence: number;
      rationale: string;
      signals: string[];
    };
    evidenceSummary: string;
    missingInformation: string[];
    reviewerChecklist: string[];
    disclaimer: string;
  };
  access: {
    canView: boolean;
    canReply: boolean;
    canResolve: boolean;
    canAppeal: boolean;
    canWithdraw: boolean;
  };
};

export type Review = {
  id: string;
  orderId: string;
  direction: ReviewDirection;
  rating: number;
  categories: Record<string, number>;
  body: string;
  state: ReviewState;
  authorName: string;
  authorRole: "buyer" | "seller";
  subjectName: string;
  isAuthor: boolean;
  createdAt: string;
  releaseAt: string;
  publishedAt: string | null;
  reportCount: number;
  openReportCount: number;
  appeal: {
    state: "OPEN" | "GRANTED" | "UPHELD";
    reason: string;
    decisionNote: string | null;
  } | null;
};

export type ReviewReport = {
  id: string;
  reviewId: string;
  reviewerName: string;
  reason: string;
  detail: string | null;
  state: "OPEN" | "DISMISSED" | "UPHELD";
  createdAt: string;
};

export type ReviewQueueItem = {
  orderId: string;
  item: string;
  deliveredAt: string | null;
  buyer: string;
  existingState: ReviewState | null;
};

/** A report as shown in the administrator moderation queue. */
export type ReviewReportItem = ReviewReport & {
  orderId: string;
  reviewBody: string;
  reviewState: ReviewState;
  authorName: string;
};

/** An open or decided review appeal with the review it belongs to. */
export type ReviewAppealItem = {
  id: string;
  reviewId: string;
  orderId: string;
  reviewBody: string;
  reviewState: ReviewState;
  authorName: string;
  reason: string;
  state: "OPEN" | "GRANTED" | "UPHELD";
  decisionNote: string | null;
  createdAt: string;
};

/** Store-scoped buyer reliability. Only merchants and administrators see it. */
export type BuyerReliability = {
  buyerRef: string;
  buyerName: string;
  publicName: string;
  profile: ReliabilityProfile;
};

export type ReviewData = {
  eligible: ReviewQueueItem[];
  mine: Review[];
  received: Review[];
  publicStore: {
    summary: RatingSummary;
    categories: CategoryAverage[];
    reviews: Review[];
  };
  moderation: {
    reports: ReviewReportItem[];
    appeals: ReviewAppealItem[];
  } | null;
  buyerReliability: BuyerReliability[] | null;
};

export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  targetView: "complaints" | "reviews" | "orders";
  targetId: string;
  readAt: string | null;
  createdAt: string;
};

export type Payout = {
  id: string;
  waybill: string;
  payoutRef: string;
  orderRef?: string | null;
  courier?: string | null;
  importBatch?: string | null;
  gross: number;
  deduction: number;
  net: number;
  /** Derived from the linked order; null when no order matches. */
  expected: number | null;
  /** net - expected; null when there is no expectation. */
  variance: number | null;
  status: PayoutStatus;
  /** PENDING until a finance user accepts the exception with a note. */
  resolutionState: "PENDING" | "RESOLVED";
  resolutionNote?: string | null;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  /** Why the row needs a disposition, or null when matched. */
  issue?: string | null;
  /** Reference of the earlier row this one duplicates. */
  duplicateOf?: string | null;
};

/** Statement-level totals, computed by the server in major units. */
export type PayoutSummary = {
  rowCount: number;
  matchedCount: number;
  shortCount: number;
  overpaidCount: number;
  unmatchedCount: number;
  duplicateCount: number;
  exceptionCount: number;
  grossPaid: number;
  deductions: number;
  netPaid: number;
  expected: number;
  variance: number;
  matchedNet: number;
  shortfall: number;
  overpayment: number;
  unmatchedNet: number;
  duplicateNet: number;
  /** Cash a finance user has verified, i.e. matched or resolved exceptions. */
  verifiedSettled: number;
};

export function emptyPayoutSummary(): PayoutSummary {
  return {
    rowCount: 0,
    matchedCount: 0,
    shortCount: 0,
    overpaidCount: 0,
    unmatchedCount: 0,
    duplicateCount: 0,
    exceptionCount: 0,
    grossPaid: 0,
    deductions: 0,
    netPaid: 0,
    expected: 0,
    variance: 0,
    matchedNet: 0,
    shortfall: 0,
    overpayment: 0,
    unmatchedNet: 0,
    duplicateNet: 0,
    verifiedSettled: 0
  };
}

export type ProductSummary = {
  id: string;
  name: string;
  description: string;
  unitPriceMinor: number;
  sku: string | null;
  imageUrl: string | null;
  stockQuantity: number;
  reservedQuantity: number;
  active: boolean;
  archived: boolean;
  createdAt: string;
};

export type CheckoutLinkSummary = {
  id: string;
  token: string;
  storeName: string;
  storeSlug: string;
  productId: string;
  productName: string;
  productDescription: string;
  productSku: string | null;
  unitPriceMinor: number;
  deliveryFeeMinor: number;
  quantity: number;
  maxUses: number | null;
  usedCount: number;
  singleUse: boolean;
  customerLabel: string | null;
  note: string | null;
  active: boolean;
  expiresAt: string | null;
  expired: boolean;
  exhausted: boolean;
  /** Confirmed orders created through this exact link. */
  orderCount: number;
  createdAt: string;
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
  if (items.length > FIELD_LIMITS.itemCount) {
    return { ok: false, error: `An order supports at most ${FIELD_LIMITS.itemCount} item lines.` };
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
    if (item.itemName.trim().length > FIELD_LIMITS.itemName) {
      return {
        ok: false,
        error: `Each item name must be ${FIELD_LIMITS.itemName} characters or fewer.`
      };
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
  /** Client-generated retry key, also accepted via the Idempotency-Key header. */
  clientRequestId?: string;
};

export const FIELD_LIMITS = {
  buyerName: 80,
  buyerPhone: 32,
  line1: 160,
  line2: 160,
  landmark: 120,
  city: 80,
  district: 80,
  postalCode: 16,
  itemName: 120,
  itemCount: 20,
  reviewerNote: 1000
} as const;

function tooLong(value: string, max: number, label: string): string | null {
  return value.length > max ? `${label} must be ${max} characters or fewer.` : null;
}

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
    clientRequestId?: unknown;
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

  const buyerName = raw.buyerName.trim();
  const buyerPhone = raw.buyerPhone.trim();
  const nameIssue = tooLong(buyerName, FIELD_LIMITS.buyerName, "Buyer name");
  if (nameIssue) return { ok: false, error: nameIssue };
  const phoneIssue = tooLong(buyerPhone, FIELD_LIMITS.buyerPhone, "Mobile number");
  if (phoneIssue) return { ok: false, error: phoneIssue };
  const phoneDigits = buyerPhone.replace(/\D/g, "");
  if (phoneDigits.length < 7 || phoneDigits.length > 15) {
    return { ok: false, error: "Enter a valid mobile number (7 to 15 digits)." };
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

  const addressIssues = [
    tooLong(baseAddress.line1, FIELD_LIMITS.line1, "Address line 1"),
    baseAddress.line2 ? tooLong(baseAddress.line2, FIELD_LIMITS.line2, "Address line 2") : null,
    baseAddress.landmark ? tooLong(baseAddress.landmark, FIELD_LIMITS.landmark, "Landmark") : null,
    tooLong(baseAddress.city, FIELD_LIMITS.city, "City"),
    tooLong(baseAddress.district, FIELD_LIMITS.district, "District"),
    baseAddress.postalCode
      ? tooLong(baseAddress.postalCode, FIELD_LIMITS.postalCode, "Postal code")
      : null
  ].filter((issue): issue is string => issue !== null);
  if (addressIssues.length > 0) {
    return { ok: false, error: addressIssues[0] };
  }

  let clientRequestId: string | undefined;
  if (typeof raw.clientRequestId === "string" && raw.clientRequestId.trim().length > 0) {
    const keyValidation = validateIdempotencyKey(raw.clientRequestId);
    if (!keyValidation.ok) return { ok: false, error: keyValidation.error };
    clientRequestId = keyValidation.key ?? undefined;
  }

  const storeSlug =
    typeof raw.storeSlug === "string" && raw.storeSlug.trim().length > 0
      ? raw.storeSlug.trim()
      : "kavindu-stores";

  if (typeof raw.token === "string" && raw.token.trim().length > 0) {
    let quantity: number | undefined;
    if (raw.quantity !== undefined) {
      if (
        typeof raw.quantity !== "number" ||
        !Number.isInteger(raw.quantity) ||
        raw.quantity < 1 ||
        raw.quantity > 20
      ) {
        return { ok: false, error: "Quantity must be an integer between 1 and 20." };
      }
      quantity = raw.quantity;
    }
    return {
      ok: true,
      data: {
        token: raw.token.trim(),
        quantity,
        storeSlug,
        buyerName,
        buyerPhone,
        address: baseAddress,
        clientRequestId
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
      buyerName,
      buyerPhone,
      address: baseAddress,
      items: itemsValidation.items,
      clientRequestId
    }
  };
}

export const ALLOWED_ORDER_TRANSITIONS: Record<string, { from: OrderState; to: OrderState }> =
  FULFILMENT_TRANSITIONS;

/**
 * Roles allowed to drive each order transition. Approval is a store decision;
 * cancellation and recovery requests may come from the buyer who owns the
 * parcel. Finance and admin roles are read-only for order state.
 */
export const ORDER_ACTION_ROLES: Record<string, readonly Role[]> = FULFILMENT_ACTION_ROLES;

export function canPerformOrderAction(role: Role, action: string): boolean {
  return canDriveOrderAction(role, action);
}

/**
 * Retry keys are opaque client tokens. Accept only URL-safe characters and a
 * bounded length so they can be indexed and logged safely.
 */
export function validateIdempotencyKey(
  value: unknown
): { ok: true; key: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, key: null };
  }
  if (typeof value !== "string") {
    return { ok: false, error: "Idempotency-Key must be a string." };
  }
  const key = value.trim();
  if (key.length < 8 || key.length > 80) {
    return { ok: false, error: "Idempotency-Key must be between 8 and 80 characters." };
  }
  if (!/^[A-Za-z0-9_-]+$/.test(key)) {
    return { ok: false, error: "Idempotency-Key may only contain letters, digits, '-' and '_'." };
  }
  return { ok: true, key };
}

/** Phone verification codes are exactly six digits. */
export function validateVerificationCode(
  value: unknown
): { ok: true; code: string } | { ok: false; error: string } {
  if (typeof value !== "string" || !/^\d{6}$/.test(value.trim())) {
    return { ok: false, error: "A six-digit verification code is required." };
  }
  return { ok: true, code: value.trim() };
}

export function resolveOrderTransition(
  currentState: OrderState,
  action: string
): { ok: true; nextState: OrderState } | { ok: false; status: number; error: string } {
  return resolveFulfilmentTransition(currentState, action);
}

export const ALLOWED_CASE_CATEGORIES: readonly CaseCategory[] = [
  "UNKNOWN",
  "BUYER_RELATED",
  "SELLER_RELATED",
  "COURIER_RELATED",
  "SHARED"
];
