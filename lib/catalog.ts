import crypto from "crypto";

/**
 * Merchant catalogue validation.
 *
 * Every rule here runs on the server before a product or checkout link is
 * written. The browser reuses the same functions for immediate field feedback,
 * but a rejected request never depends on the UI having run them.
 */

export const PRODUCT_LIMITS = {
    name: 120,
    description: 600,
    sku: 40,
    imageUrl: 500,
    priceMinor: 100_000_000,
    stock: 100_000,
    listSize: 200
} as const;

export const LINK_LIMITS = {
    quantity: 20,
    maxUses: 1000,
    priceMinor: 100_000_000,
    deliveryFeeMinor: 10_000_000,
    customerLabel: 80,
    note: 240,
    tokenLength: 24
} as const;

const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/;

export type ProductPayload = {
    name: string;
    description: string;
    sku: string | null;
    imageUrl: string | null;
    unitPriceMinor: number;
    stockQuantity: number;
    active: boolean;
};

export type CheckoutLinkPayload = {
    productId: string;
    unitPriceMinor: number;
    deliveryFeeMinor: number;
    quantity: number;
    maxUses: number | null;
    singleUse: boolean;
    customerLabel: string | null;
    note: string | null;
    expiresAt: string | null;
    active: boolean;
};

function isMinor(value: unknown, max: number): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max;
}

function optionalText(value: unknown, max: number): string | null | undefined {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    return trimmed.length <= max ? trimmed : undefined;
}

/** Accepts an absolute http(s) URL or a same-origin path; rejects scripts. */
function normaliseImageUrl(value: unknown): string | null | undefined {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    if (trimmed.length > PRODUCT_LIMITS.imageUrl) return undefined;
    if (trimmed.startsWith("/")) return trimmed;
    try {
        const url = new URL(trimmed);
        if (url.protocol === "http:" || url.protocol === "https:") return trimmed;
    } catch {
        // fall through to the invalid result
    }
    return undefined;
}

export function validateProductPayload(
    body: unknown
): { ok: true; data: ProductPayload } | { ok: false; error: string } {
    if (!body || typeof body !== "object") {
        return { ok: false, error: "Product details must be a JSON object." };
    }
    const raw = body as Record<string, unknown>;

    if (typeof raw.name !== "string" || raw.name.trim().length === 0) {
        return { ok: false, error: "Product name is required." };
    }
    const name = raw.name.trim();
    if (name.length > PRODUCT_LIMITS.name) {
        return { ok: false, error: `Product name must be ${PRODUCT_LIMITS.name} characters or fewer.` };
    }

    const description = typeof raw.description === "string" ? raw.description.trim() : "";
    if (description.length > PRODUCT_LIMITS.description) {
        return {
            ok: false,
            error: `Description must be ${PRODUCT_LIMITS.description} characters or fewer.`
        };
    }

    const sku = optionalText(raw.sku, PRODUCT_LIMITS.sku);
    if (sku === undefined) {
        return { ok: false, error: "SKU must be 2 to 40 letters, digits, '.', '_' or '-'." };
    }
    if (sku !== null && !SKU_PATTERN.test(sku)) {
        return { ok: false, error: "SKU must start with a letter or digit and use only letters, digits, '.', '_' or '-'." };
    }

    const imageUrl = normaliseImageUrl(raw.imageUrl);
    if (imageUrl === undefined) {
        return { ok: false, error: "Image must be an https URL or a path beginning with '/'." };
    }

    if (!isMinor(raw.unitPriceMinor, PRODUCT_LIMITS.priceMinor) || raw.unitPriceMinor === 0) {
        return { ok: false, error: "Unit price must be a whole number of cents greater than zero." };
    }

    if (
        typeof raw.stockQuantity !== "number" ||
        !Number.isInteger(raw.stockQuantity) ||
        raw.stockQuantity < 0 ||
        raw.stockQuantity > PRODUCT_LIMITS.stock
    ) {
        return { ok: false, error: `Stock must be a whole number between 0 and ${PRODUCT_LIMITS.stock}.` };
    }

    const active = raw.active === undefined ? true : raw.active;
    if (typeof active !== "boolean") {
        return { ok: false, error: "Availability must be true or false." };
    }

    return {
        ok: true,
        data: {
            name,
            description,
            sku,
            imageUrl,
            unitPriceMinor: raw.unitPriceMinor,
            stockQuantity: raw.stockQuantity,
            active
        }
    };
}

export function validateCheckoutLinkPayload(
    body: unknown
): { ok: true; data: CheckoutLinkPayload } | { ok: false; error: string } {
    if (!body || typeof body !== "object") {
        return { ok: false, error: "Checkout link details must be a JSON object." };
    }
    const raw = body as Record<string, unknown>;

    if (typeof raw.productId !== "string" || raw.productId.trim().length === 0) {
        return { ok: false, error: "Select the product this link sells." };
    }

    if (!isMinor(raw.unitPriceMinor, LINK_LIMITS.priceMinor) || raw.unitPriceMinor === 0) {
        return { ok: false, error: "Link price must be a whole number of cents greater than zero." };
    }
    if (
        !isMinor(raw.deliveryFeeMinor ?? 0, LINK_LIMITS.deliveryFeeMinor)
    ) {
        return { ok: false, error: "Delivery fee must be a whole number of cents." };
    }

    const quantity = raw.quantity ?? 1;
    if (
        typeof quantity !== "number" ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > LINK_LIMITS.quantity
    ) {
        return { ok: false, error: `Quantity must be a whole number between 1 and ${LINK_LIMITS.quantity}.` };
    }

    const singleUse = raw.singleUse === true;
    let maxUses: number | null = null;
    if (!singleUse && raw.maxUses !== undefined && raw.maxUses !== null && raw.maxUses !== "") {
        if (
            typeof raw.maxUses !== "number" ||
            !Number.isInteger(raw.maxUses) ||
            raw.maxUses < 1 ||
            raw.maxUses > LINK_LIMITS.maxUses
        ) {
            return { ok: false, error: `Usage limit must be a whole number between 1 and ${LINK_LIMITS.maxUses}.` };
        }
        maxUses = raw.maxUses;
    }

    const customerLabel = optionalText(raw.customerLabel, LINK_LIMITS.customerLabel);
    if (customerLabel === undefined) {
        return { ok: false, error: `Customer label must be ${LINK_LIMITS.customerLabel} characters or fewer.` };
    }
    const note = optionalText(raw.note, LINK_LIMITS.note);
    if (note === undefined) {
        return { ok: false, error: `Note must be ${LINK_LIMITS.note} characters or fewer.` };
    }

    let expiresAt: string | null = null;
    if (typeof raw.expiresAt === "string" && raw.expiresAt.trim().length > 0) {
        const parsed = new Date(raw.expiresAt);
        if (Number.isNaN(parsed.getTime())) {
            return { ok: false, error: "Expiry must be a valid date and time." };
        }
        if (parsed.getTime() <= Date.now()) {
            return { ok: false, error: "Expiry must be in the future." };
        }
        expiresAt = parsed.toISOString();
    }

    const active = raw.active === undefined ? true : raw.active;
    if (typeof active !== "boolean") {
        return { ok: false, error: "Active state must be true or false." };
    }

    return {
        ok: true,
        data: {
            productId: raw.productId.trim(),
            unitPriceMinor: raw.unitPriceMinor,
            deliveryFeeMinor: (raw.deliveryFeeMinor as number | undefined) ?? 0,
            quantity,
            maxUses,
            singleUse,
            customerLabel,
            note,
            expiresAt,
            active
        }
    };
}

/**
 * A checkout token is a bearer credential for a priced order. It is generated
 * with 144 bits of entropy and is URL-safe so it can be pasted into a message.
 */
export function generateCheckoutToken(): string {
    return crypto.randomBytes(18).toString("base64url");
}

export type LinkAvailabilityInput = {
    active: boolean;
    expiresAt: string | null;
    maxUses: number | null;
    usedCount: number;
    productActive: boolean;
    availableStock: number;
    requestedQuantity: number;
};

export type LinkAvailability = {
    sellable: boolean;
    reason: string | null;
};

/** Server-side gate applied before a checkout link can create an order. */
export function checkoutLinkAvailability(input: LinkAvailabilityInput): LinkAvailability {
    if (!input.active) return { sellable: false, reason: "This checkout link is inactive." };
    if (!input.productActive) {
        return { sellable: false, reason: "The product on this link is no longer available." };
    }
    if (input.expiresAt && new Date(input.expiresAt).getTime() <= Date.now()) {
        return { sellable: false, reason: "This checkout link has expired." };
    }
    if (input.maxUses !== null && input.usedCount >= input.maxUses) {
        return { sellable: false, reason: "This checkout link has reached its usage limit." };
    }
    if (input.availableStock < input.requestedQuantity) {
        return {
            sellable: false,
            reason: `Only ${input.availableStock} unit${input.availableStock === 1 ? "" : "s"} left in stock.`
        };
    }
    return { sellable: true, reason: null };
}
