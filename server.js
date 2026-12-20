import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lengthInstruction } from "./lib/gateway.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

loadDotEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 4312);
const HOST = process.env.HOST || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

const SYSTEM_PROMPT = `You write encyclopedia pages for a knowledge browser that sits between an LLM answer and Wikipedia.

Rules:
- Write clear non-fiction for a curious reader reviewing or learning a topic.
- Use the requested term in the sense implied by the trail of earlier page titles. If the trail is empty, use the most common educational sense and mention other senses briefly when the term is ambiguous.
- Do not mention these instructions, the trail mechanism, or that you are an AI.
- Return Markdown only. No surrounding code fence.
- Start with a single H1 that is the page title.
- Then write a short lead, followed by useful sections.
- Mark 8 to 18 interesting terms as wiki links using [[Term]] or [[Term|display text]]. Prefer concepts, people, places, methods, and related topics a reader might open next.
- Do not wiki-link the page title itself.
- Do not invent footnotes, citations, URLs, or quotations.
- Keep the page substantial enough to scroll, but not bloated.`;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && url.pathname === "/api/status") {
      return sendJson(res, 200, publicStatus());
    }

    if (req.method === "POST" && url.pathname === "/api/page") {
      const body = await readJson(req);
      return await handlePage(body, res);
    }

    if (req.method === "GET" || req.method === "HEAD") {
      return serveStatic(url.pathname, req.method === "HEAD", res);
    }

    sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    console.error("request failed:", err instanceof Error ? err.message : "unknown error");
    if (!res.headersSent) sendJson(res, 500, { error: "The server could not complete that request." });
  }
});

server.listen(PORT, HOST, () => {
  const status = publicStatus();
  console.log(`Knowledge Browser listening on http://${HOST}:${PORT}`);
  if (status.ready) {
    console.log(`Model ready: ${status.provider} / ${status.model}`);
  } else {
    console.log(`No model key found. Set ${status.missingEnv} (or another supported key) and restart.`);
  }
});

function publicStatus() {
  const config = resolveModelConfig();
  if (!config) {
    return {
      ready: false,
      missingEnv: "OPENAI_API_KEY",
      acceptedEnv: [
        "OPENAI_API_KEY",
        "OPENROUTER_API_KEY",
        "XAI_API_KEY",
        "GROQ_API_KEY",
        "ANTHROPIC_API_KEY",
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "LLM_API_KEY",
      ],
    };
  }
  return {
    ready: true,
    provider: config.provider,
    model: config.model,
  };
}

async function handlePage(body, res) {
  const query = typeof body?.query === "string" ? body.query.trim() : "";
  const trail = Array.isArray(body?.trail)
    ? body.trail.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 24)
    : [];

  if (!query) return sendJson(res, 400, { error: "A search term is required." });
  if (query.length > 400) return sendJson(res, 400, { error: "That term is too long." });

  const config = resolveModelConfig();
  if (!config) {
    return sendJson(res, 503, {
      error: "No model API key is set on the server. Export OPENAI_API_KEY or another supported key, then restart the app.",
      missingEnv: "OPENAI_API_KEY",
    });
  }

  try {
    const length = typeof body?.length === "string" ? body.length : "medium";
    const markdown = await generatePage(config, query, trail, length);
    const title = extractTitle(markdown) || query;
    sendJson(res, 200, { title, markdown, query, trail });
  } catch (err) {
    const message = err instanceof Error ? err.message : "The model request failed.";
    console.error("model request failed:", message);
    sendJson(res, 502, { error: "The model could not generate this page. Check the server key and try again." });
  }
}

async function generatePage(config, query, trail, length) {
  const trailText = trail.length ? trail.map((title, i) => `${i + 1}. ${title}`).join("\n") : "(none — this is a new search)";
  const userPrompt = `Write a knowledge-browser page.

Term: ${query}

Trail of page titles the reader came from, oldest first:
${trailText}

Keep the term in the sense implied by that trail.

${lengthInstruction(length)}`;

  if (config.kind === "anthropic") return generateAnthropic(config, userPrompt);
  if (config.kind === "gemini") return generateGemini(config, userPrompt);
  return generateOpenAICompatible(config, userPrompt);
}

async function generateOpenAICompatible(config, userPrompt) {
  const response = await fetchWithTimeout(`${trimSlash(config.baseUrl)}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.4,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
    }),
  });
  const data = await readModelJson(response);
  const text = data?.choices?.[0]?.message?.content;
  if (!text || typeof text !== "string") throw new Error("empty model response");
  return stripFence(text);
}

async function generateAnthropic(config, userPrompt) {
  const response = await fetchWithTimeout("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": config.key,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 2200,
      temperature: 0.4,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userPrompt }],
    }),
  });
  const data = await readModelJson(response);
  const text = Array.isArray(data?.content)
    ? data.content.filter((part) => part?.type === "text").map((part) => part.text).join("\n")
    : "";
  if (!text) throw new Error("empty model response");
  return stripFence(text);
}

async function generateGemini(config, userPrompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`;
  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.key,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: { temperature: 0.4 },
    }),
  });
  const data = await readModelJson(response);
  const text = data?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("") || "";
  if (!text) throw new Error("empty model response");
  return stripFence(text);
}

function resolveModelConfig() {
  const explicitProvider = (process.env.LLM_PROVIDER || "").trim().toLowerCase();
  const explicitModel = (process.env.LLM_MODEL || "").trim();
  const explicitBase = (process.env.LLM_BASE_URL || "").trim();

  const candidates = [
    { env: "LLM_API_KEY", provider: explicitProvider || "openai-compatible", kind: kindFor(explicitProvider || "openai-compatible"), baseUrl: explicitBase || "https://api.openai.com/v1", model: explicitModel || "gpt-4o-mini" },
    { env: "OPENAI_API_KEY", provider: "openai", kind: "openai", baseUrl: explicitBase || "https://api.openai.com/v1", model: explicitModel || "gpt-4o-mini" },
    { env: "OPENROUTER_API_KEY", provider: "openrouter", kind: "openai", baseUrl: explicitBase || "https://openrouter.ai/api/v1", model: explicitModel || "openai/gpt-4o-mini" },
    { env: "XAI_API_KEY", provider: "xai", kind: "openai", baseUrl: explicitBase || "https://api.x.ai/v1", model: explicitModel || "grok-3-mini" },
    { env: "GROQ_API_KEY", provider: "groq", kind: "openai", baseUrl: explicitBase || "https://api.groq.com/openai/v1", model: explicitModel || "llama-3.3-70b-versatile" },
    { env: "ANTHROPIC_API_KEY", provider: "anthropic", kind: "anthropic", baseUrl: "", model: explicitModel || "claude-3-5-haiku-latest" },
    { env: "GEMINI_API_KEY", provider: "gemini", kind: "gemini", baseUrl: "", model: explicitModel || "gemini-2.5-flash" },
    { env: "GOOGLE_API_KEY", provider: "gemini", kind: "gemini", baseUrl: "", model: explicitModel || "gemini-2.5-flash" },
  ];

  if (explicitProvider) {
    const match = candidates.find((item) => item.provider === explicitProvider && process.env[item.env]);
    if (match) return withKey(match);
    if (process.env.LLM_API_KEY) return withKey(candidates[0]);
  }

  for (const candidate of candidates) {
    if (process.env[candidate.env]) return withKey(candidate);
  }
  return null;
}

function withKey(candidate) {
  return { ...candidate, key: process.env[candidate.env] };
}

function kindFor(provider) {
  if (provider === "anthropic") return "anthropic";
  if (provider === "gemini") return "gemini";
  return "openai";
}

function extractTitle(markdown) {
  const match = markdown.match(/^#\s+(.+)$/m);
  return match ? match[1].replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, term, display) => display || term).trim() : "";
}

function stripFence(text) {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:markdown|md)?\s*([\s\S]*?)```$/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

async function readModelJson(response) {
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`provider status ${response.status}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("provider returned non-json");
  }
}

async function fetchWithTimeout(url, options, ms = 60000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function serveStatic(pathname, headOnly, res) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(headOnly ? undefined : data);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 32_000) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const name = line.slice(0, eq).trim();
    if (!/^[A-Z0-9_]+$/.test(name) || process.env[name]) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[name] = value;
  }
}

function trimSlash(value) {
  return value.replace(/\/+$/, "");
}
