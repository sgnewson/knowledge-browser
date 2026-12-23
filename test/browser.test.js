import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

let browser;
let origin;
// Native Ctrl-click can start navigation before Playwright attaches to a new tab.
const server = createServer(async (req, res) => {
  const path = new URL(req.url, origin).pathname;
  const file = path === "/" ? "index.html" : path.slice(1);
  const types = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml" };
  try {
    const data = await readFile(new URL(`../public/${file}`, import.meta.url));
    res.writeHead(200, { "Content-Type": types[file.split(".").at(-1)] });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
before(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
});
after(async () => {
  await browser?.close();
  server.close();
});

async function openBrowser(t) {
  const context = await browser.newContext();
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  await context.addInitScript(() => {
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
      const links = request.query === "Root" ? "\n\n[[Alpha|First link]] and [[Beta]]\n\n" + "More text.\n\n".repeat(90) : "";
      const markdown = `# ${request.query}\n\n${request.context || "generic"}${links}`;
      const events = [{ type: "delta", text: markdown }];
      if (mode === "error") events.push({ type: "error", error: "Provider failed" });
      else if (mode !== "eof") events.push({ type: "done", markdown });
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""));
    };
  });
  await page.goto(origin);
  await page.waitForSelector('body[data-ready]');
  return page;
}

async function search(page, query, mode) {
  const count = await page.evaluate(mode => {
    window.nextResponse = mode;
    return requests.length;
  }, mode);
  await page.fill("#search-input", query);
  await page.press("#search-input", "Enter");
  if (mode === "wait") await page.waitForFunction(n => requests.length > n, count);
  else await settle(page);
}

async function settle(page) {
  await page.waitForFunction(() => document.body.dataset.ready && !document.querySelector("#regen-btn").disabled);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function newTab(page, selector, options = { modifiers: ["Control"] }) {
  const [tab] = await Promise.all([
    page.context().waitForEvent("page"),
    page.click(selector, options),
  ]);
  await tab.waitForSelector("body[data-ready]", { state: "attached" });
  return tab;
}

test("native article and graph links open different nodes without moving the source tab", async t => {
  const page = await openBrowser(t);
  await page.fill("#context-input", "beginner");
  await search(page, "Root");
  const root = new URL(page.url());
  assert.ok(root.searchParams.get("n"));
  assert.equal(await page.locator("a.graph-node").count(), 1);
  const child = await newTab(page, 'a[data-term="Alpha"]');
  await settle(child);
  const url = new URL(child.url());
  assert.equal(url.searchParams.get("s"), root.searchParams.get("s"));
  assert.notEqual(url.searchParams.get("n"), root.searchParams.get("n"));
  assert.equal(url.hash, "");
  assert.equal(await child.textContent("#page-body h1"), "Alpha");
  assert.deepEqual(await child.evaluate(() => requests[0].trail), ["Root"]);
  assert.equal(await child.inputValue("#context-input"), "beginner");
  await page.waitForSelector('a.graph-node:text-is("Alpha")');
  assert.equal(page.url(), root.href);
  assert.equal(await page.textContent(".graph-node.is-current"), "Root");
  assert.equal(await page.locator('a[data-term="Alpha"]').evaluate(a => a.href), child.url());

  const duplicate = await newTab(page, 'a.graph-node:text-is("Alpha")');
  await settle(duplicate);
  assert.equal(duplicate.url(), child.url());
  assert.equal(await duplicate.evaluate(() => requests.length), 0);
  const middle = await newTab(child, 'a.graph-node:text-is("Root")', { button: "middle" });
  await settle(middle);
  assert.equal(middle.url(), root.href);
  assert.equal(await middle.evaluate(() => requests.length), 0);

  await page.evaluate(() => document.querySelector(".center").scrollTo(0, 540));
  await page.waitForTimeout(320);
  await child.reload();
  await settle(child);
  assert.equal(child.url(), url.href);
  assert.equal(await child.textContent("#page-body h1"), "Alpha");
  assert.equal(await child.evaluate(() => requests.length), 0);
  await page.reload();
  await settle(page);
  assert.equal(await page.evaluate(() => document.querySelector(".center").scrollTop), 540);
  assert.equal(await middle.evaluate(() => document.querySelector(".center").scrollTop), 0);
});

test("concurrent siblings survive reload and each tab has independent history and variants", async t => {
  const page = await openBrowser(t);
  await search(page, "Root");
  const root = page.url();
  const other = await newTab(page, ".graph-node");
  await Promise.all([page.click('[data-term="Alpha"]'), other.click('[data-term="Beta"]')]);
  for (const tab of [page, other]) {
    await tab.waitForSelector(".graph-node:nth-of-type(3)");
    await settle(tab);
    await tab.reload();
    await settle(tab);
    assert.equal(await tab.locator(".graph-node").count(), 3);
  }
  assert.equal(await page.textContent("#page-body h1"), "Alpha");
  assert.equal(await other.textContent("#page-body h1"), "Beta");
  await page.goBack();
  await settle(page);
  assert.equal(page.url(), root);
  assert.equal(await other.textContent("#page-body h1"), "Beta");
  await other.click('.graph-node:text-is("Root")');
  await other.click('[data-length="short"]');
  await settle(other);
  assert.equal(await page.getAttribute('[data-length="medium"]', "aria-pressed"), "true");
  assert.equal(page.url(), root);
  const copy = await newTab(other, ".graph-node.is-current");
  await settle(copy);
  assert.equal(await copy.getAttribute('[data-length="short"]', "aria-pressed"), "true");
  assert.equal(await copy.evaluate(() => requests.length), 0);
  await page.goForward();
  await settle(page);
  assert.equal(await page.textContent("#page-body h1"), "Alpha");
});

test("two tabs following an unopened link share a single generation", async t => {
  const page = await openBrowser(t);
  await search(page, "Root");
  const target = await page.locator('[data-term="Alpha"]').evaluate(a => a.href);
  const tabs = await Promise.all([page.context().newPage(), page.context().newPage()]);
  await Promise.all(tabs.map(async tab => {
    await tab.goto(target);
    await settle(tab);
    assert.equal(await tab.textContent("#page-body h1"), "Alpha");
  }));
  assert.equal(tabs[0].url(), tabs[1].url());
  const counts = await Promise.all(tabs.map(tab => tab.evaluate(() => requests.length)));
  assert.equal(counts[0] + counts[1], 1);
});

test("New Session preserves the old graph for Back, bookmarks and other tabs", async t => {
  const page = await openBrowser(t);
  await search(page, "Root");
  const other = await newTab(page, '[data-term="Alpha"]');
  await settle(other);
  await page.click('[data-term="Alpha"]');
  await page.waitForSelector('#page-body h1:text-is("Alpha")');
  await page.click('[data-length="short"]');
  await settle(page);
  const bookmark = new URL(page.url());
  assert.ok(bookmark.searchParams.has("v"));

  await page.getByRole("button", { name: "New Session" }).click();
  await page.waitForSelector('body[data-ready] #home');
  const fresh = new URL(page.url());
  assert.ok(fresh.searchParams.get("s"));
  assert.notEqual(fresh.searchParams.get("s"), bookmark.searchParams.get("s"));
  assert.deepEqual([...fresh.searchParams.keys()], ["s"]);
  assert.equal(await page.locator(".graph-node").count(), 0);
  assert.equal(await other.textContent(".graph-node.is-current"), "Alpha");

  await page.goBack();
  await settle(page);
  assert.equal(page.url(), bookmark.href);
  assert.equal(await page.textContent("#page-body h1"), "Alpha");
  assert.equal(await page.locator(".graph-node").count(), 2);
  await page.goForward();
  await page.waitForSelector('body[data-ready] #home');
  assert.equal(page.url(), fresh.href);
  await search(page, "Separate");
  assert.equal(await page.locator(".graph-node").count(), 1);
  assert.equal(await other.locator(".graph-node").count(), 2);

  const reopened = await page.context().newPage();
  await reopened.goto(bookmark.href);
  await settle(reopened);
  assert.equal(await reopened.textContent("#page-body h1"), "Alpha");
  assert.equal(await reopened.getAttribute('[data-length="short"]', "aria-pressed"), "true");
  assert.equal(await reopened.locator(".graph-node").count(), 2);
  assert.equal(await reopened.evaluate(() => requests.length), 0);
});

test("a waiting tab takes over when the generating tab closes", async t => {
  const owner = await openBrowser(t);
  await search(owner, "Pending", "wait");
  const follower = await owner.context().newPage();
  await follower.goto(owner.url());
  await follower.waitForSelector('body[data-ready]');
  await follower.waitForFunction(async () => (await navigator.locks.query()).pending.length === 1);
  assert.equal(await follower.evaluate(() => requests.length), 0);
  await owner.close();
  await settle(follower);
  assert.equal(await follower.textContent("#page-body h1"), "Pending");
  assert.equal(await follower.evaluate(() => requests.length), 1);
});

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
  await page.evaluate(() => {
    const model = "moonshotai/kimi-k3";
    const activeKey = JSON.stringify(["medium", model, "low", "beginner"]);
    const variant = { status: "ready", title: "Topic", markdown: "# Topic\n\nbeginner", length: "medium", model, effort: "low" };
    localStorage.setItem("kb-session:legacy123", JSON.stringify({
      currentId: "topic", nodes: [{ id: "topic", query: "Topic", activeKey, variants: { [activeKey]: variant } }],
    }));
    sessionStorage.clear();
  });
  await page.goto(`${origin}/?s=legacy123`);
  await settle(page);
  assert.equal(new URL(page.url()).searchParams.get("n"), "topic");
  assert.equal(await page.evaluate(() => localStorage.getItem("kb-session:legacy123")), null);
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
