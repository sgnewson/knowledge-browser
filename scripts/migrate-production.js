import { runner } from "node-pg-migrate";
import { Client } from "pg";

async function migrate() {
  if (process.env.VERCEL_ENV !== "production") {
    console.log("Skipping database migrations outside production.");
    return;
  }

  const direct = process.env.DATABASE_URL_UNPOOLED;
  const runtime = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL;
  if (!direct || !runtime) {
    throw new Error("Production requires DATABASE_URL_UNPOOLED and a runtime database URL.");
  }

  // The runner holds a session advisory lock, so it needs a direct connection.
  const timeouts = { connectionTimeoutMillis: 15000, lock_timeout: 15000, statement_timeout: 60000 };
  await runner({
    databaseUrl: { connectionString: direct, ...timeouts },
    dir: "migrations",
    migrationsTable: "pgmigrations",
    direction: "up",
    checkOrder: true,
    singleTransaction: true,
    advisoryLockMode: "wait",
  });

  // Check the application's actual database, not just the migration target.
  // EXPLAIN without ANALYZE validates columns and permissions without writing a row.
  const client = new Client({ connectionString: runtime, connectionTimeoutMillis: 15000, query_timeout: 15000 });
  try {
    await client.connect();
    await client.query(`EXPLAIN INSERT INTO page_logs (
      query, trail, length, model, effort, first_token_ms, last_token_ms,
      response_chars, response_bytes, blob_pathname, error
    ) VALUES ('', '[]'::jsonb, NULL, NULL, NULL, NULL, NULL, 0, 0, NULL, NULL)`);
    console.log("Verified page_logs INSERT against the runtime database.");
  } finally {
    await client.end();
  }
}

await migrate();
