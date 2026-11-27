import { db } from "@/lib/db";

/**
 * Resolves the one store a merchant identity may manage.
 *
 * Membership is the authorisation boundary: every product, link and order write
 * compares the row's store_id with this value. If a legacy database has no
 * membership row the single existing store is used so the demo keeps working,
 * but a merchant can never see or edit a second store's catalogue.
 */
export async function resolveManagedStoreId(userRef: string): Promise<string | null> {
    const membership = await db.query<{ store_id: string }>(
        "SELECT store_id FROM store_members WHERE user_ref = $1 ORDER BY created_at ASC LIMIT 1",
        [userRef]
    );
    if (membership.rows.length > 0) return membership.rows[0].store_id;

    const fallback = await db.query<{ id: string }>(
        "SELECT id FROM stores ORDER BY created_at ASC LIMIT 1"
    );
    return fallback.rows[0]?.id ?? null;
}

export async function assertStoreMembership(
    userRef: string,
    storeId: string
): Promise<boolean> {
    const res = await db.query<{ exists: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM store_members WHERE user_ref = $1 AND store_id = $2) AS exists",
        [userRef, storeId]
    );
    return res.rows[0]?.exists ?? false;
}

/**
 * Whether a merchant identity may act on a row in `storeId`.
 *
 * An explicit membership always wins. Legacy databases that predate the
 * membership table are only allowed when the platform still has a single store,
 * so upgrading never grants access to a second store by accident.
 */
export async function canManageStore(userRef: string, storeId: string): Promise<boolean> {
    const res = await db.query<{ has_membership: boolean; matches: boolean; store_count: string }>(
        `
      SELECT
        EXISTS (SELECT 1 FROM store_members WHERE user_ref = $1) AS has_membership,
        EXISTS (SELECT 1 FROM store_members WHERE user_ref = $1 AND store_id = $2) AS matches,
        (SELECT COUNT(*) FROM stores)::text AS store_count
    `,
        [userRef, storeId]
    );
    const row = res.rows[0];
    if (!row) return false;
    if (row.matches) return true;
    return !row.has_membership && Number(row.store_count) === 1;
}
