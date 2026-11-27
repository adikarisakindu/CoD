import { Pool } from "pg";

/**
 * Removes rows written by automated runs (`is_test = true`) without touching
 * operational data. Child rows that restrict deletion are removed first so a
 * test order never blocks the cleanup on a foreign key.
 *
 *   npm run db:cleanup-test
 */
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
    console.error("DATABASE_URL is not set. Run with: node --env-file=.env.local db/cleanup-test-data.ts");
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

        let removedLines = 0;
        let removedSnapshots = 0;
        let removedCases = 0;
        let removedReviews = 0;

        // A run can also file against a seeded order, so every row marked by
        // the test session is collected, not just rows under a test order.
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

        const orders = await client.query(
            "DELETE FROM orders WHERE is_test = true RETURNING display_reference"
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
