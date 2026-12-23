import assert from "node:assert/strict";
import test from "node:test";
import { logPageToDb } from "../lib/db.js";

test("the Blob SDK uploads Markdown privately and Postgres receives only its pathname", async t => {
  // Use the real SDKs, but intercept both requests before they reach the network.
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = {
    DATABASE_URL: "postgresql://test:test@db.example.org/logs",
    BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_mock_fake",
  };
  let upload;
  let insert;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const request = new Request(url, init);
    if (request.method === "PUT") {
      const pathname = new URL(request.url).searchParams.get("pathname");
      upload = { pathname, headers: request.headers, body: await request.text() };
      return Response.json({ pathname, url: `https://mock.private.blob.vercel-storage.com/${pathname}` });
    }
    insert = await request.json();
    return Response.json({ fields: [], rows: [], rowCount: 1 });
  });

  const markdown = "# Topic\n\nPrivate article text.";
  await logPageToDb({ query: "Topic", trail: [], markdown });

  assert.ok(upload, "the SDK must accept private uploads");
  assert.equal(upload.headers.get("x-vercel-blob-access"), "private");
  assert.match(upload.headers.get("x-content-type"), /^text\/markdown/);
  assert.match(upload.pathname, /^pages\/[a-f0-9-]+\.md$/);
  assert.equal(upload.body, markdown);
  assert.match(insert.query, /blob_pathname/);
  assert.ok(insert.params.includes(upload.pathname));
  assert.ok(!insert.params.includes(markdown));
});
