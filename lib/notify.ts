/**
 * In-app notifications for complaints and reviews.
 *
 * The write happens inside the same transaction as the domain change, so a
 * notification can never announce something that rolled back. Recipients are
 * the demo session identities, which keeps the demo self-contained without
 * storing e-mail addresses.
 */

export const STORE_MERCHANT_REF = "demo-owner";
export const ADMIN_REF = "demo-admin";
export const DEMO_STORE_SLUG = "kavindu-stores";

export type Queryable = {
    query: (text: string, values?: unknown[]) => Promise<unknown>;
};

export type NotificationDraft = {
    recipientRef: string;
    recipientRole: string;
    title: string;
    body: string;
    targetView: "complaints" | "reviews" | "orders";
    targetId: string;
    isTest: boolean;
};

export async function pushNotifications(client: Queryable, items: NotificationDraft[]): Promise<void> {
    const unique = new Map<string, NotificationDraft>();
    for (const item of items) {
        if (!item.recipientRef) continue;
        unique.set(`${item.recipientRef}:${item.targetView}:${item.targetId}:${item.title}`, item);
    }
    for (const item of unique.values()) {
        await client.query(
            `
            INSERT INTO notifications (
                recipient_ref, recipient_role, title, body, target_view, target_id, is_test
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            `,
            [
                item.recipientRef,
                item.recipientRole,
                item.title,
                item.body,
                item.targetView,
                item.targetId,
                item.isTest
            ]
        );
    }
}

/** Who receives a notification when `actorRole` writes to a complaint. */
export function counterpartRecipient(input: {
    actorRole: "buyer" | "seller" | "admin" | "system";
    buyerRef: string | null;
}): { ref: string; role: "buyer" | "seller" } | null {
    if (input.actorRole === "buyer") {
        return { ref: STORE_MERCHANT_REF, role: "seller" };
    }
    if (input.actorRole === "seller" && input.buyerRef) {
        return { ref: input.buyerRef, role: "buyer" };
    }
    return null;
}