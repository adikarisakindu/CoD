import fs from "fs";
import path from "path";
import { Pool } from "pg";

/**
 * Non-destructive migration runner.
 *
 * The original seed script recreated the schema from scratch. Existing
 * installations already hold operational rows, so this runner records what has
 * been applied and only executes files that are still pending. On a database
 * that predates the ledger, the baseline files are marked as applied because
 * their tables already exist; only later files run.
 */
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
    console.error("DATABASE_URL is not set. Run with: node --env-file=.env.local db/migrate.ts");
    process.exit(1);
}

const pool = new Pool({ connectionString });

async function tableExists(client: import("pg").PoolClient, name: string): Promise<boolean> {
    const res = await client.query<{ exists: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1) AS exists",
        [name]
    );
    return res.rows[0]?.exists ?? false;
}

async function migrate() {
    const migrationsDir = path.join(process.cwd(), "db", "migrations");
    const files = fs
        .readdirSync(migrationsDir)
        .filter((file) => file.endsWith(".sql"))
        .sort();

    const client = await pool.connect();
    try {
        await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);

        const appliedRes = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
        const applied = new Set(appliedRes.rows.map((row) => row.name));

        // Baseline detection: a seeded legacy database has the original tables but
        // no ledger. Mark those files as applied instead of re-running CREATE TABLE.
        if (applied.size === 0 && (await tableExists(client, "stores"))) {
            for (const file of files) {
                if (file.startsWith("005")) break;
                await client.query(
                    "INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING",
                    [file]
                );
                applied.add(file);
                console.log(`baseline  ${file} (already present)`);
            }
        }

        let ran = 0;
        for (const file of files) {
            if (applied.has(file)) continue;
            const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
            await client.query("BEGIN");
            try {
                await client.query(sql);
                await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
                await client.query("COMMIT");
                ran += 1;
                console.log(`applied   ${file}`);
            } catch (error) {
                await client.query("ROLLBACK").catch(() => undefined);
                throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
            }
        }

        console.log(ran === 0 ? "Schema is up to date." : `Applied ${ran} migration(s).`);
    } finally {
        client.release();
        await pool.end();
    }
}

migrate().catch((error) => {
    console.error(error);
    process.exit(1);
});
