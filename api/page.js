import { getVercelOidcToken } from "@vercel/oidc";
import { extractTitle, generatePage, parsePageRequest } from "../lib/gateway.js";

export const config = {
  maxDuration: 120,
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const parsed = parsePageRequest(readBody(req));
  if (parsed.error) {
    res.status(parsed.status).json({ error: parsed.error });
    return;
  }

  try {
    const token = process.env.AI_GATEWAY_API_KEY || (await getVercelOidcToken());
    if (!token) {
      res.status(503).json({ error: "AI Gateway is not signed in on this deployment." });
      return;
    }
    const generated = await generatePage(token, parsed);
    logPage(parsed, generated.timing);
    const markdown = generated.markdown;
    res.status(200).json({
      title: extractTitle(markdown) || parsed.query,
      markdown,
      query: parsed.query,
      trail: parsed.trail,
      length: parsed.length,
      model: parsed.model,
      effort: parsed.effort,
    });
  } catch (err) {
    const status = err?.status;
    logPage(parsed, err?.timing, err instanceof Error ? err.message : "unknown");
    const error =
      status === 401 || status === 403
        ? "AI Gateway refused the deployment credential."
        : status === 402 || status === 429
          ? "AI Gateway could not run that query. Check the team credits or spend limit, then try again."
          : "The model could not generate this page. Try again.";
    res.status(502).json({ error });
  }
}

function logPage(parsed, timing, error) {
  const entry = {
    operation: "knowledge-browser.page",
    term: parsed.query,
    context: parsed.trail,
    length: parsed.length,
    model: parsed.model,
    effort: parsed.effort || null,
    firstTokenMs: timing?.firstTokenMs ?? null,
    lastTokenMs: timing?.lastTokenMs ?? null,
  };
  if (error) {
    entry.error = error;
    console.error(JSON.stringify(entry));
    return;
  }
  console.log(JSON.stringify(entry));
}

function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return {};
}
