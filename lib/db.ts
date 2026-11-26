import { Pool } from "pg";

const globalForDb = globalThis as typeof globalThis & {
  codMasterPool?: Pool;
};

function getDatabaseUrl() {
  const value = process.env.DATABASE_URL;
  if (!value) {
    throw new Error("DATABASE_URL is not configured. Add it to .env.local.");
  }
  return value;
}

export const db = globalForDb.codMasterPool ?? new Pool({
  connectionString: getDatabaseUrl(),
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000
});

if (process.env.NODE_ENV !== "production") {
  globalForDb.codMasterPool = db;
}
