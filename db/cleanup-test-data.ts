import { Pool } from "pg";

/**
 * Removes rows written by automated runs (`is_test = true`) without touching
 * operational data. Child rows that restrict deletion are removed first so a
 * test order never blocks the cleanup on a foreign key.
 *
 * Stock reserved by a test order is returned to the seeded product before the
 * order is deleted, so repeated test runs cannot drain real inventory.
 *
 *   npm run db:cleanup-test
 */
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
    console.error("DATABASE_URL is missing. Run with: node --env-file=.env.local db/cleanup-test-data.ts");
    process.exit(1);
}

const pool = new Pool({ connectionString });

async function cleanup() {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const testOrders = await client.query<{ id: string }>(
            "SELECT id FROM orders WHERE is_test = true FOR UPDATE"
        );
        const testOrderIds = testOrders.rows.map((row) => row.id);

        // Release reservations still held by test orders on real products.
        if (testOrderIds.length > 0) {
            await client.query(
                `
                WITH held AS (
                    SELECT ol.product_id,
                           SUM(ol.quantity) FILTER (WHERE o.inventory_state = 'RESERVED')::int AS reserved_qty,
                           SUM(ol.quantity) FILTER (WHERE o.inventory_state IN ('RESERVED', 'DISPATCHED'))::int AS consumed_qty
                    FROM order_lines ol
                    JOIN orders o ON o.id = ol.order_id
                    WHERE o.id = ANY($1::uuid[])
                      AND ol.product_id IS NOT NULL
                    GROUP BY ol.product_id
                )
                UPDATE products p
                SET stock_quantity = p.stock_quantity + COALESCE(held.consumed_qty, 0),
                    reserved_quantity = GREATEST(0, p.reserved_quantity - COALESCE(held.reserved_qty, 0)),
                    updated_at = NOW()
                FROM held
                WHERE p.id = held.product_id AND p.is_test = false
                `,
                [testOrderIds]
            );
        }

        const testPayouts = await client.query<{ id: string }>(
            "SELECT id FROM payouts WHERE is_test = true OR order_id = ANY($1::uuid[])",
            [testOrderIds]
        );
        const payoutIds = testPayouts.rows.map((row) => row.id);
        if (payoutIds.length > 0) {
            await client.query("DELETE FROM payout_events WHERE payout_id = ANY($1::uuid[])", [payoutIds]);
            await client.query("DELETE FROM payouts WHERE id = ANY($1::uuid[])", [payoutIds]);
        }

        let removedLines = 0;
        let removedSnapshots = 0;
        let removedCases = 0;
        let removedReviews = 0;

        const caseIds = await client.query<{ id: string }>(
            "SELECT id FROM cases WHERE is_test = true OR order_id = ANY($1::uuid[])",
            [testOrderIds]
        );
        const complaintIds = caseIds.rows.map((row) => row.id);
        if (complaintIds.length > 0) {
            await client.query(
                "DELETE FROM complaint_evidence WHERE case_id = ANY($1::uuid[])",
                [complaintIds]
            );
            await client.query(
                "DELETE FROM complaint_appeals WHERE case_id = ANY($1::uuid[])",
                [complaintIds]
            );
            await client.query(
                "DELETE FROM complaint_events WHERE case_id = ANY($1::uuid[])",
                [complaintIds]
            );
            await client.query(
                "DELETE FROM complaint_messages WHERE case_id = ANY($1::uuid[])",
                [complaintIds]
            );
        }
        const cases = await client.query(
            "DELETE FROM cases WHERE id = ANY($1::uuid[])",
            [complaintIds]
        );

        const reviewIds = await client.query<{ id: string }>(
            "SELECT id FROM reviews WHERE is_test = true OR order_id = ANY($1::uuid[])",
            [testOrderIds]
        );
        const reviewRows = reviewIds.rows.map((row) => row.id);
        if (reviewRows.length > 0) {
            await client.query(
                "DELETE FROM review_events WHERE review_id = ANY($1::uuid[])",
                [reviewRows]
            );
            await client.query(
                "DELETE FROM review_appeals WHERE review_id = ANY($1::uuid[])",
                [reviewRows]
            );
            await client.query(
                "DELETE FROM review_reports WHERE review_id = ANY($1::uuid[])",
                [reviewRows]
            );
        }
        const reviews = await client.query(
            "DELETE FROM reviews WHERE id = ANY($1::uuid[])",
            [reviewRows]
        );
        removedCases = cases.rowCount ?? 0;
        removedReviews = reviews.rowCount ?? 0;

        // A test session can report or moderate a seeded review. Those child
        // rows carry their own flag, so they are removed without touching the
        // seeded review itself or its original audit trail.
        const testReports = await client.query(
            "DELETE FROM review_reports WHERE is_test = true"
        );
        const testReviewAppeals = await client.query(
            "DELETE FROM review_appeals WHERE is_test = true"
        );
        const testReviewEvents = await client.query(
            "DELETE FROM review_events WHERE is_test = true"
        );

        if (testOrderIds.length > 0) {
            const lines = await client.query(
                "DELETE FROM order_lines WHERE order_id = ANY($1::uuid[])",
                [testOrderIds]
            );
            const snapshots = await client.query(
                "DELETE FROM order_address_snapshots WHERE order_id = ANY($1::uuid[])",
                [testOrderIds]
            );
            removedLines = lines.rowCount ?? 0;
            removedSnapshots = snapshots.rowCount ?? 0;
        }

        const notifications = await client.query(
            "DELETE FROM notifications WHERE is_test = true"
        );

        // Deleting an order cascades to its immutable event history.
        const orders = await client.query(
            "DELETE FROM orders WHERE is_test = true RETURNING display_reference"
        );

        // Catalogue rows created by a run, including their links. Products that
        // historical order lines still point at are kept (the FK sets NULL).
        const testLinks = await client.query(
            "DELETE FROM checkout_links WHERE is_test = true"
        );
        const testProducts = await client.query(
            "DELETE FROM products WHERE is_test = true"
        );

        const users = await client.query(
            `
        DELETE FROM users u
        WHERE u.is_test = true
          AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.buyer_id = u.id)
        RETURNING display_name
      `
        );

        await client.query("COMMIT");

        console.log(
            `Removed ${orders.rowCount ?? 0} test order(s), ${removedLines} line(s), ` +
            `${removedSnapshots} address snapshot(s), ${removedCases} case(s), ` +
            `${removedReviews} review(s), ${testReports.rowCount ?? 0} report(s), ` +
            `${testReviewAppeals.rowCount ?? 0} review appeal(s), ` +
            `${testReviewEvents.rowCount ?? 0} review event(s), ` +
            `${payoutIds.length} payout(s), ${testLinks.rowCount ?? 0} checkout link(s), ` +
            `${testProducts.rowCount ?? 0} product(s), ` +
            `${notifications.rowCount ?? 0} notification(s) and ` +
            `${users.rowCount ?? 0} test user(s).`
        );
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        console.error("Test-data cleanup failed:", error);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

cleanup();
