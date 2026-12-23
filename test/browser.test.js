import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

let browser;
before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
});
after(async () => browser?.close());

async function openBrowser(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(4000);
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    const file = new URL(`../public${path === "/" ? "/index.html" : path}`, import.meta.url);
    return route.fulfill({ path: fileURLToPath(file) });
  });
  await page.addInitScript(() => {
    window.requests = [];
    window.fetch = async (url, options) => {
      if (url === "/api/status") return Response.json({ ready: true });
      const request = JSON.parse(options.body);
      window.requests.push(request);
      const mode = window.nextResponse;
      window.nextResponse = null;
      if (mode === "wait") {
        return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason)));
      }
      // Deliver delta and terminal event together so the queued frame runs last.
      const markdown = `# ${request.query}\n\n${request.context || "generic"}`;
      const events = [{ type: "delta", text: markdown }];
      if (mode === "error") events.push({ type: "error", error: "Provider failed" });
      else if (mode !== "eof") events.push({ type: "done", markdown });
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""));
    };
  });
  await page.goto("http://localhost/");
  return page;
}

async function search(page, query, mode) {
  await page.evaluate(mode => { window.nextResponse = mode; }, mode);
  await page.fill("#search-input", query);
  await page.press("#search-input", "Enter");
  if (mode !== "wait") await settle(page);
}

async function settle(page) {
  await page.waitForFunction(() => !document.querySelector("#regen-btn").disabled);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test("Back resumes an interrupted page with its original context", async t => {
  const page = await openBrowser(t);
  await page.fill("#context-input", "beginner");
  await search(page, "First", "wait");
  await page.fill("#context-input", "advanced");
  await search(page, "Second");
  await page.goBack();
  await settle(page);
  assert.equal(await page.inputValue("#context-input"), "beginner");
  assert.deepEqual(await page.evaluate(() => requests.map(r => r.context)), ["beginner", "advanced", "beginner"]);
  await page.goForward();
  await settle(page);
  assert.equal(await page.inputValue("#context-input"), "advanced");
  assert.equal(await page.evaluate(() => requests.length), 3);
});

test("pending requests survive reload and restored variants stay separated by context", async t => {
  const page = await openBrowser(t);
  await page.fill("#context-input", "beginner");
  await search(page, "Topic", "wait");
  await page.reload();
  await settle(page);
  assert.equal(await page.evaluate(() => requests[0].context), "beginner");
  await page.reload();
  await page.fill("#context-input", "");
  await search(page, "Topic");
  assert.equal(await page.textContent("#page-body p"), "generic");
  await page.fill("#context-input", "beginner");
  await search(page, "Topic");
  assert.equal(await page.textContent("#page-body p"), "beginner");
  assert.equal(await page.evaluate(() => requests.length), 1);
});

test("legacy sessions recover context from the variant key, not the current settings", async t => {
  const page = await openBrowser(t);
  await page.fill("#context-input", "beginner");
  await search(page, "Topic");
  await page.evaluate(() => {
    const key = `kb-session:${new URL(location.href).searchParams.get("s")}`;
    const saved = JSON.parse(localStorage.getItem(key));
    const node = saved.nodes[0];
    delete node.variants[node.activeKey].context;
    localStorage.setItem(key, JSON.stringify(saved));
    sessionStorage.clear();
  });
  await page.reload();
  assert.equal(await page.inputValue("#context-input"), "beginner");
  await page.fill("#context-input", "");
  await page.click('[data-length="short"]');
  await settle(page);
  await page.click('[data-length="medium"]');
  await settle(page);
  assert.equal(await page.textContent("#page-body p"), "generic");
});

test("a late animation frame cannot overwrite success or failure", async t => {
  const page = await openBrowser(t);
  await search(page, "Success");
  assert.equal(await page.isVisible("#page-status"), false);
  await search(page, "Failure", "error");
  assert.match(await page.innerText("#page-status"), /Provider failed/);
  assert.equal(await page.isVisible("#page-status.error"), true);
});

test("EOF without done leaves a readable error, not a cached page", async t => {
  const page = await openBrowser(t);
  await search(page, "Interrupted", "eof");
  assert.match(await page.innerText("#page-status"), /Incomplete page/);
  await page.reload();
  assert.match(await page.innerText("#page-status"), /Incomplete page/);
  assert.equal(await page.textContent("#page-body p"), "generic");
  await page.click('[data-length="short"]');
  await settle(page);
  await page.click('[data-length="medium"]');
  await settle(page);
  assert.deepEqual(await page.evaluate(() => requests.map(r => r.length)), ["short", "medium"]);
  assert.equal(await page.isVisible("#page-status"), false);
});
