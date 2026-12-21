import { neon } from "@neondatabase/serverless";
import { put } from "@vercel/blob";
import { randomUUID } from "node:crypto";

let sql;

function getSql() {
  if (sql) return sql;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL;
  if (!url) return null;
  sql = neon(url);
  return sql;
}

async function storeMarkdown(markdown) {
  if (!markdown) return null;
  try {
    const pathname = `pages/${randomUUID()}.md`;
    const blob = await put(pathname, markdown, {
      access: "private",
      contentType: "text/markdown; charset=utf-8",
      addRandomSuffix: false,
    });
    return blob.pathname;
  } catch (err) {
    console.error("Failed to store markdown in Blob:", err);
    return null;
  }
}

export async function logPageToDb(entry) {
  const db = getSql();
  if (!db) {
    console.warn("No DATABASE_URL configured; skipping page log");
    return;
  }

  const blobPathname = await storeMarkdown(entry.markdown);

  try {
    const trailJson = entry.trail ? JSON.stringify(entry.trail) : null;
    await db`
      INSERT INTO page_logs (
        query, trail, length, model, effort,
        first_token_ms, last_token_ms,
        response_chars, response_bytes,
        blob_pathname, error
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
        ${blobPathname},
        ${entry.error}
      )
    `;
  } catch (err) {
    console.error("Failed to write page log to database:", err);
  }
}
