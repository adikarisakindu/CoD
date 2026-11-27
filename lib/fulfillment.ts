/**
 * Order fulfilment state machine.
 *
 * Fulfilment, payment, reconciliation and dispute are separate dimensions on an
 * order. This module owns only the fulfilment dimension: which action an actor
 * may take from which state, what evidence the action must carry, and which
 * inventory side effect the transition causes.
 *
 * The module is pure (no database or framework imports) so the very same rules
 * run in the browser for contextual buttons and on the server before a write.
 */

export const ORDER_STATES = [
    "CONFIRMED",
    "APPROVED",
    "PACKING",
    "READY_FOR_DISPATCH",
    "DISPATCHED",
    "IN_TRANSIT",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "ATTEMPT_FAILED",
    "RETURN_REQUESTED",
    "RETURN_IN_TRANSIT",
    "RETURNED",
    "CANCELLED",
    "REJECTED"
] as const;

export type OrderState = (typeof ORDER_STATES)[number];

export type ActorRole = "merchant" | "buyer" | "finance" | "admin";

export type ActionGroup = "decision" | "fulfilment" | "delivery" | "recovery" | "buyer";

export type ActionRule = {
    action: string;
    label: string;
    group: ActionGroup;
    from: readonly OrderState[];
    to: OrderState;
    roles: readonly ActorRole[];
    /** A written reason is mandatory for irreversible or adverse transitions. */
    requiresReason: boolean;
    /** Courier, waybill and dispatch date must be supplied. */
    requiresShipment: boolean;
    /** The button this action renders as in the merchant workspace. */
    tone: "primary" | "secondary" | "ghost" | "danger";
};

export const ORDER_ACTIONS: readonly ActionRule[] = [
    {
        action: "approve",
        label: "Approve order",
        group: "decision",
        from: ["CONFIRMED"],
        to: "APPROVED",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "primary"
    },
    {
        action: "reject",
        label: "Reject order",
        group: "decision",
        from: ["CONFIRMED"],
        to: "REJECTED",
        roles: ["merchant"],
        requiresReason: true,
        requiresShipment: false,
        tone: "danger"
    },
    {
        action: "cancel",
        label: "Cancel order",
        group: "decision",
        from: ["CONFIRMED", "APPROVED", "PACKING", "READY_FOR_DISPATCH"],
        to: "CANCELLED",
        roles: ["merchant", "buyer"],
        requiresReason: true,
        requiresShipment: false,
        tone: "danger"
    },
    {
        action: "start_packing",
        label: "Start packing",
        group: "fulfilment",
        from: ["APPROVED"],
        to: "PACKING",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "primary"
    },
    {
        action: "mark_ready",
        label: "Mark ready for dispatch",
        group: "fulfilment",
        from: ["PACKING"],
        to: "READY_FOR_DISPATCH",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "primary"
    },
    {
        action: "dispatch",
        label: "Dispatch with courier",
        group: "fulfilment",
        from: ["READY_FOR_DISPATCH"],
        to: "DISPATCHED",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: true,
        tone: "primary"
    },
    {
        action: "mark_in_transit",
        label: "Mark in transit",
        group: "delivery",
        from: ["DISPATCHED"],
        to: "IN_TRANSIT",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "secondary"
    },
    {
        action: "mark_out_for_delivery",
        label: "Mark out for delivery",
        group: "delivery",
        from: ["IN_TRANSIT"],
        to: "OUT_FOR_DELIVERY",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "secondary"
    },
    {
        action: "mark_delivered",
        label: "Record delivery",
        group: "delivery",
        from: ["DISPATCHED", "IN_TRANSIT", "OUT_FOR_DELIVERY"],
        to: "DELIVERED",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "primary"
    },
    {
        action: "mark_attempt_failed",
        label: "Record failed attempt",
        group: "delivery",
        from: ["DISPATCHED", "IN_TRANSIT", "OUT_FOR_DELIVERY"],
        to: "ATTEMPT_FAILED",
        roles: ["merchant"],
        requiresReason: true,
        requiresShipment: false,
        tone: "danger"
    },
    {
        action: "request_redelivery",
        label: "Request redelivery",
        group: "recovery",
        from: ["ATTEMPT_FAILED"],
        to: "READY_FOR_DISPATCH",
        roles: ["buyer", "merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "secondary"
    },
    {
        action: "reattempt",
        label: "Redispatch parcel",
        group: "recovery",
        from: ["ATTEMPT_FAILED"],
        to: "DISPATCHED",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: true,
        tone: "primary"
    },
    {
        action: "request_return",
        label: "Request return",
        group: "recovery",
        from: ["DELIVERED"],
        to: "RETURN_REQUESTED",
        roles: ["buyer", "merchant"],
        requiresReason: true,
        requiresShipment: false,
        tone: "secondary"
    },
    {
        action: "start_return",
        label: "Start return transit",
        group: "recovery",
        from: ["RETURN_REQUESTED"],
        to: "RETURN_IN_TRANSIT",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "secondary"
    },
    {
        action: "confirm_return",
        label: "Confirm parcel returned",
        group: "recovery",
        from: ["RETURN_IN_TRANSIT"],
        to: "RETURNED",
        roles: ["merchant"],
        requiresReason: false,
        requiresShipment: false,
        tone: "primary"
    }
];

const ACTION_BY_NAME = new Map(ORDER_ACTIONS.map((rule) => [rule.action, rule]));

export function actionRule(action: string): ActionRule | undefined {
    return ACTION_BY_NAME.get(action);
}

/** Actions the given role may perform from the current state. */
export function availableOrderActions(role: ActorRole, state: OrderState): ActionRule[] {
    return ORDER_ACTIONS.filter(
        (rule) => rule.roles.includes(role) && rule.from.includes(state)
    );
}

export function canPerformOrderAction(role: ActorRole, action: string): boolean {
    const rule = ACTION_BY_NAME.get(action);
    return rule ? rule.roles.includes(role) : false;
}

export function resolveOrderTransition(
    currentState: OrderState,
    action: string
): { ok: true; nextState: OrderState } | { ok: false; status: number; error: string } {
    const rule = ACTION_BY_NAME.get(action);
    if (!rule) {
        return { ok: false, status: 400, error: `Unsupported order action '${action}'.` };
    }
    if (!rule.from.includes(currentState)) {
        return {
            ok: false,
            status: 409,
            error: `Cannot '${action}' an order in state '${currentState}'.`
        };
    }
    return { ok: true, nextState: rule.to };
}

/** Backwards-compatible single-source map used by older callers. */
export const ALLOWED_ORDER_TRANSITIONS: Record<string, { from: OrderState; to: OrderState }> =
    Object.fromEntries(
        ORDER_ACTIONS.map((rule) => [rule.action, { from: rule.from[0], to: rule.to }])
    );

export const ORDER_ACTION_ROLES: Record<string, readonly ActorRole[]> = Object.fromEntries(
    ORDER_ACTIONS.map((rule) => [rule.action, rule.roles])
);

export type ActionDetails = {
    reason?: string;
    courier?: string;
    waybill?: string;
    courierChargeMinor?: number;
    dispatchedAt?: string;
    note?: string;
};

export type ValidatedActionDetails = {
    reason: string | null;
    courier: string | null;
    waybill: string | null;
    courierChargeMinor: number | null;
    dispatchedAt: string | null;
    note: string | null;
};

const COURIER_PATTERN = /^[\p{L}\p{N} .&'()-]{2,80}$/u;
const WAYBILL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{2,63}$/;

/**
 * Validates the payload that accompanies a transition. Reasons are required for
 * adverse actions so the audit trail always explains why a parcel stopped.
 */
export function validateActionDetails(
    rule: ActionRule,
    raw: unknown
): { ok: true; details: ValidatedActionDetails } | { ok: false; error: string } {
    const input = (raw ?? {}) as ActionDetails;
    if (input === null || typeof input !== "object") {
        return { ok: false, error: "Action details must be an object." };
    }

    const reason =
        typeof input.reason === "string" && input.reason.trim().length > 0
            ? input.reason.trim()
            : null;
    if (rule.requiresReason && (!reason || reason.length < 3)) {
        return { ok: false, error: `A reason of at least 3 characters is required to ${rule.label.toLowerCase().replace(/^record /, "record ")}.` };
    }
    if (reason && reason.length > 500) {
        return { ok: false, error: "Reason must be 500 characters or fewer." };
    }

    const note =
        typeof input.note === "string" && input.note.trim().length > 0
            ? input.note.trim()
            : null;
    if (note && note.length > 500) {
        return { ok: false, error: "Note must be 500 characters or fewer." };
    }

    let courier: string | null = null;
    let waybill: string | null = null;
    let courierChargeMinor: number | null = null;
    let dispatchedAt: string | null = null;

    if (rule.requiresShipment) {
        if (typeof input.courier !== "string" || !COURIER_PATTERN.test(input.courier.trim())) {
            return { ok: false, error: "Select a courier (2 to 80 letters, digits or spaces)." };
        }
        if (typeof input.waybill !== "string" || !WAYBILL_PATTERN.test(input.waybill.trim())) {
            return {
                ok: false,
                error: "Enter a waybill or tracking reference (3 to 64 letters, digits, '.', '_', '/' or '-')."
            };
        }
        courier = input.courier.trim();
        waybill = input.waybill.trim();

        const charge = input.courierChargeMinor;
        if (charge !== undefined && charge !== null) {
            if (typeof charge !== "number" || !Number.isInteger(charge) || charge < 0 || charge > 10_000_000) {
                return { ok: false, error: "Courier charge must be a whole number of cents between 0 and 10,000,000." };
            }
            courierChargeMinor = charge;
        }

        if (typeof input.dispatchedAt === "string" && input.dispatchedAt.trim().length > 0) {
            const parsed = new Date(input.dispatchedAt);
            if (Number.isNaN(parsed.getTime())) {
                return { ok: false, error: "Dispatch date is not a valid date." };
            }
            if (parsed.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
                return { ok: false, error: "Dispatch date cannot be in the future." };
            }
            dispatchedAt = parsed.toISOString();
        }
    }

    return {
        ok: true,
        details: { reason, courier, waybill, courierChargeMinor, dispatchedAt, note }
    };
}

export type InventoryEffect = "consume" | "release" | "restore" | "none";

/**
 * How a fulfilment transition moves physical stock.
 *
 * Policy:
 *  - stock is reserved when the order is confirmed (handled at creation);
 *  - the reservation is consumed when the parcel leaves the store;
 *  - cancelling or rejecting before dispatch returns the reservation;
 *  - a confirmed return puts the parcel back into sellable stock;
 *  - delivery, transit updates and failed attempts do not change stock.
 */
export function inventoryEffect(from: OrderState, to: OrderState): InventoryEffect {
    if (to === "DISPATCHED") return "consume";
    if (to === "CANCELLED" || to === "REJECTED") return "release";
    if (to === "RETURNED") return "restore";
    // A return request on a delivered parcel is physical stock that has not yet
    // arrived back at the store, so nothing is sellable until it is confirmed.
    if (from === "RETURNED") return "none";
    return "none";
}

export const PAYMENT_STATES = ["PENDING", "COLLECTED", "SETTLED", "REFUND_DUE", "REFUNDED"] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

export const RECONCILIATION_STATES = ["PENDING", "MATCHED", "EXCEPTION"] as const;
export type ReconciliationState = (typeof RECONCILIATION_STATES)[number];

export const DISPUTE_STATES = ["NONE", "OPEN", "RESOLVED"] as const;
export type DisputeState = (typeof DISPUTE_STATES)[number];

export const INVENTORY_STATES = ["NONE", "RESERVED", "DISPATCHED", "RELEASED", "RETURNED"] as const;
export type InventoryState = (typeof INVENTORY_STATES)[number];

/** Payment consequence of a fulfilment transition, unless finance has settled it. */
export function paymentEffect(to: OrderState): PaymentState | null {
    if (to === "DELIVERED") return "COLLECTED";
    if (to === "RETURNED") return "REFUND_DUE";
    return null;
}

/**
 * Inventory dimension value after applying the effect.
 *
 * A transition that does not touch physical stock must carry the current
 * inventory dimension forward. Resetting it to NONE on approval would lose the
 * reservation, so dispatch could never consume it.
 */
export function inventoryStateAfter(
    effect: InventoryEffect,
    to: OrderState,
    current: InventoryState = "NONE"
): InventoryState {
    if (effect === "release") return "RELEASED";
    if (effect === "restore") return "RETURNED";
    if (effect === "consume") return "DISPATCHED";
    if (to === "RETURN_REQUESTED" || to === "RETURN_IN_TRANSIT") return "DISPATCHED";
    return current;
}
