import { neon } from "@neondatabase/serverless";

let sql;

function getSql() {
  if (sql) return sql;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL;
  if (!url) return null;
  sql = neon(url);
  return sql;
}

export async function logPageToDb(entry) {
  const db = getSql();
  if (!db) {
    console.warn("No DATABASE_URL configured; skipping page log");
    return;
  }

  try {
    const trailJson = entry.trail ? JSON.stringify(entry.trail) : null;
    await db`
      INSERT INTO page_logs (
        query, trail, length, model, effort,
        first_token_ms, last_token_ms,
        response_chars, response_bytes,
        markdown, error
      ) VALUES (
        ${entry.query},
        ${trailJson}::jsonb,
        ${entry.length},
        ${entry.model},
        ${entry.effort},
        ${entry.firstTokenMs},
        ${entry.lastTokenMs},
        ${entry.responseChars},
        ${entry.responseBytes},
        ${entry.markdown},
        ${entry.error}
      )
    `;
  } catch (err) {
    console.error("Failed to write page log to database:", err);
  }
}
