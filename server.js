import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generatePiPage, parseStartup, piReady, printDevHelp } from "./lib/dev.js";
import {
  DEFAULT_LENGTH,
  DEFAULT_MODEL,
  LENGTHS,
  MODELS,
  SYSTEM_PROMPT,
  buildUserPrompt,
  combineSignals,
  extractTitle,
  fullPrompt,
  gatewayStatus,
  generatePage as generateGatewayPage,
  parsePageRequest,
  readerContext,
  stripFence,
} from "./lib/gateway.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "public");
const PUBLIC_PREFIX = PUBLIC_DIR + path.sep;

loadDotEnv(path.join(__dirname, ".env"));
loadDotEnv(path.join(__dirname, ".env.local"));

let startup;
try {
  startup = parseStartup(process.argv);
} catch (err) {
  console.error(err instanceof Error ? err.message : "Could not read startup options.");
  process.exit(1);
}
if (startup.help) {
  printDevHelp();
  process.exit(0);
}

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

const ACCEPTED_ENV = [
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "XAI_API_KEY",
  "GROQ_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "AI_GATEWAY_API_KEY",
  "LLM_API_KEY",
];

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
    if (!res.headersSent) {
      const message = err instanceof Error && (err.message === "invalid json" || err.message === "body too large")
        ? "Invalid request payload."
        : "The server could not complete that request.";
      const status = message === "Invalid request payload." ? 400 : 500;
      sendJson(res, status, { error: message });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  const status = publicStatus();
  console.log(`Knowledge Browser listening on http://${HOST}:${PORT}`);
  if (status.ready) {
    const efforts = status.models.map((model) => `${model.id}${model.efforts?.length ? ` (${model.efforts.join(", ")})` : ""}`).join("; ");
    console.log(`Model ready: ${status.provider} / ${status.model}`);
    if (efforts) console.log(`Models: ${efforts}`);
  } else {
    console.log(status.message);
  }
});

function catalogLengths() {
  return Object.entries(LENGTHS).map(([id, item]) => ({ id, label: item.label }));
}

function publicStatus() {
  const config = resolveModelConfig();
  if (!config) {
    return {
      ready: false,
      missingEnv: startup.provider === "gateway" ? "AI_GATEWAY_API_KEY" : "OPENAI_API_KEY",
      acceptedEnv: ACCEPTED_ENV,
      message: missingMessage(),
      lengths: catalogLengths(),
      models: publicModels(startup.models.length ? startup.models : MODELS),
      defaultModel: startup.models[0]?.id || DEFAULT_MODEL,
      defaultLength: DEFAULT_LENGTH,
    };
  }
  if (config.kind === "gateway" && !startup.models.length && !startup.provider) {
    return gatewayStatus();
  }
  return {
    ready: config.ready !== false,
    provider: config.provider,
    model: config.model,
    message: config.message || "",
    lengths: catalogLengths(),
    models: publicModels(config.models),
    defaultModel: config.model,
    defaultLength: DEFAULT_LENGTH,
  };
}

function publicModels(models) {
  return models.map(({ id, label, efforts }) => ({ id, label, efforts: efforts || [] }));
}

function missingMessage() {
  if (startup.provider === "pi") return "Pi is not available. Install pi, or pass --pi with the executable path.";
  if (startup.provider === "gateway") return "Set AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN, then restart the app.";
  return "No model API key is set on the server. Export OPENAI_API_KEY, set AI_GATEWAY_API_KEY, or start with --provider pi.";
}

async function handlePage(body, res) {
  const query = typeof body?.query === "string" ? body.query.trim() : "";
  const trail = Array.isArray(body?.trail)
    ? body.trail.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 24)
    : [];

  if (!query) return sendJson(res, 400, { error: "A search term is required." });
  if (query.length > 400) return sendJson(res, 400, { error: "That term is too long." });
  if (body?.length && !LENGTHS[body.length]) {
    return sendJson(res, 400, { error: "Choose a short, medium, or long page." });
  }

  const config = resolveModelConfig();
  if (!config || config.ready === false) {
    return sendJson(res, 503, {
      error: config?.message || missingMessage(),
      missingEnv: startup.provider === "gateway" ? "AI_GATEWAY_API_KEY" : "OPENAI_API_KEY",
    });
  }

  let gatewayRequest = null;
  if (config.kind === "gateway") {
    gatewayRequest = parsePageRequest(body, config.models);
    if (gatewayRequest.error) {
      return sendJson(res, gatewayRequest.status || 400, { error: gatewayRequest.error });
    }
  } else if (config.kind === "pi" && body?.model && !config.models.some((item) => item.id === body.model)) {
    return sendJson(res, 400, { error: "That model is not available in this browser." });
  }

  const length = LENGTHS[body?.length] ? body.length : DEFAULT_LENGTH;
  const matchedModel = config.models.find((item) => item.id === body?.model) || config.models[0];
  const model = gatewayRequest ? gatewayRequest.model : matchedModel.id;
  const requestedEffort = typeof body?.effort === "string" ? body.effort : "";
  const effort = gatewayRequest
    ? gatewayRequest.effort
    : matchedModel.efforts.includes(requestedEffort)
      ? requestedEffort
      : "";

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    Connection: "keep-alive",
  });

  const abortController = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abortController.abort();
  });

  const sendEvent = (payload) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
  const prompt = fullPrompt({
    query,
    trail,
    length,
    context: readerContext(body?.context),
    model,
    effort,
    maxTokens: LENGTHS[length]?.maxTokens,
  });
  sendEvent({ type: "prompt", prompt });

  try {
    let markdown = "";
    if (config.kind === "gateway") {
      const generated = await generateGatewayPage(
        config.key,
        gatewayRequest,
        (text) => sendEvent({ type: "delta", text }),
        abortController.signal,
      );
      markdown = generated.markdown;
    } else if (config.kind === "pi") {
      markdown = await generatePiPage({
        bin: config.piBin,
        model,
        effort,
        query,
        trail,
        length,
        context: readerContext(body?.context),
        onDelta: (text) => sendEvent({ type: "delta", text }),
        signal: abortController.signal,
      });
    } else {
      markdown = await generateLocalPage(
        { ...config, model, effort, context: readerContext(body?.context) },
        query,
        trail,
        length,
        (text) => sendEvent({ type: "delta", text }),
        abortController.signal,
      );
    }

    const title = extractTitle(markdown) || query;
    sendEvent({
      type: "done",
      title,
      markdown,
      query,
      trail,
      length,
      model,
      effort,
      prompt,
    });
  } catch (err) {
    if (abortController.signal.aborted) return;
    const message = err instanceof Error ? err.message : "The model request failed.";
    console.error("model request failed:", message);
    sendEvent({
      type: "error",
      error: config.kind === "pi"
        ? "Pi could not generate this page. Check the model and try again."
        : "The model could not generate this page. Check the server key and try again.",
    });
  } finally {
    if (!res.writableEnded) res.end();
  }
}

async function generateLocalPage(config, query, trail, length, onDelta, signal) {
  const lengthInfo = LENGTHS[length] || LENGTHS[DEFAULT_LENGTH];
  const userPrompt = buildUserPrompt(query, trail, length, config.context);
  const combinedSignal = combineSignals(lengthInfo.timeoutMs, signal);

  if (config.kind === "anthropic") {
    return generateAnthropic(config, userPrompt, lengthInfo.maxTokens, onDelta, combinedSignal);
  }
  if (config.kind === "gemini") {
    return generateGemini(config, userPrompt, lengthInfo.maxTokens, onDelta, combinedSignal);
  }
  return generateOpenAICompatible(config, userPrompt, lengthInfo.maxTokens, onDelta, combinedSignal);
}

async function generateOpenAICompatible(config, userPrompt, maxTokens, onDelta, signal) {
  const payload = {
    model: config.model,
    max_tokens: maxTokens,
    temperature: 0.4,
    stream: true,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
  };
  if (config.effort) payload.reasoning_effort = config.effort;

  const response = await fetch(`${trimSlash(config.baseUrl)}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    await response.text().catch(() => "");
    throw new Error(`provider status ${response.status}`);
  }

  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text || typeof text !== "string") throw new Error("empty model response");
    const cleaned = stripFence(text);
    if (onDelta) onDelta(cleaned);
    return cleaned;
  }

  let text = "";
  await readSseLines(response, (data) => {
    if (data === "[DONE]") return;
    const chunk = safeJson(data);
    const piece = chunk?.choices?.[0]?.delta?.content;
    if (typeof piece === "string" && piece) {
      text += piece;
      if (onDelta) onDelta(piece);
    }
  });

  if (!text) throw new Error("empty model response");
  return stripFence(text);
}

async function generateAnthropic(config, userPrompt, maxTokens, onDelta, signal) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": config.key,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: maxTokens,
      temperature: 0.4,
      stream: true,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userPrompt }],
    }),
    signal,
  });

  if (!response.ok) {
    await response.text().catch(() => "");
    throw new Error(`provider status ${response.status}`);
  }

  let text = "";
  await readSseLines(response, (data) => {
    const event = safeJson(data);
    if (event?.type === "content_block_delta" && event?.delta?.type === "text_delta" && typeof event.delta.text === "string") {
      text += event.delta.text;
      if (onDelta) onDelta(event.delta.text);
    }
  });

  if (!text) throw new Error("empty model response");
  return stripFence(text);
}

async function generateGemini(config, userPrompt, maxTokens, onDelta, signal) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:streamGenerateContent?alt=sse`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.key,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: maxTokens,
      },
    }),
    signal,
  });

  if (!response.ok) {
    await response.text().catch(() => "");
    throw new Error(`provider status ${response.status}`);
  }

  let text = "";
  await readSseLines(response, (data) => {
    const chunk = safeJson(data);
    const parts = chunk?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return;
    const piece = parts.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
    if (piece) {
      text += piece;
      if (onDelta) onDelta(piece);
    }
  });

  if (!text) throw new Error("empty model response");
  return stripFence(text);
}

async function readSseLines(response, onData) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("empty model response");
  const decoder = new TextDecoder();
  let buffer = "";
  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (payload) onData(payload);
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) handleLine(line);
    }
    buffer += decoder.decode();
    if (buffer) {
      for (const line of buffer.split(/\r?\n/)) handleLine(line);
    }
  } finally {
    reader.releaseLock?.();
  }
}

function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function catalogModels() {
  if (startup.models.length) return startup.models;
  return MODELS.map(({ id, label, efforts, temperature }) => ({ id, label, efforts, temperature }));
}

function gatewayConfig() {
  const key = process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN;
  const models = catalogModels();
  if (!key) {
    return {
      ready: false,
      kind: "gateway",
      provider: "vercel-ai-gateway",
      model: models[0]?.id || DEFAULT_MODEL,
      models,
      message: missingMessage(),
    };
  }
  return {
    ready: true,
    kind: "gateway",
    provider: "vercel-ai-gateway",
    key,
    model: models[0].id,
    models,
  };
}

function piConfig() {
  const models = startup.models;
  if (!models.length) {
    return {
      ready: false,
      kind: "pi",
      provider: "pi",
      model: "",
      models: [],
      piBin: startup.piBin,
      message: "Pass at least one model, for example --model openai/gpt-4o-mini:low,medium,high",
    };
  }
  if (!piReady(startup.piBin)) {
    return {
      ready: false,
      kind: "pi",
      provider: "pi",
      model: models[0].id,
      models,
      piBin: startup.piBin,
      message: missingMessage(),
    };
  }
  return {
    ready: true,
    kind: "pi",
    provider: "pi",
    model: models[0].id,
    models,
    piBin: startup.piBin,
  };
}

function resolveModelConfig() {
  if (startup.provider === "pi") return piConfig();
  if (startup.provider === "gateway") return gatewayConfig();

  const explicitProvider = (process.env.LLM_PROVIDER || "").trim().toLowerCase();
  const explicitModel = (process.env.LLM_MODEL || "").trim();
  const explicitBase = (process.env.LLM_BASE_URL || "").trim();

  const openRouterCatalog = MODELS.map(({ id, label, efforts }) => ({ id, label, efforts }));
  if (explicitModel && !openRouterCatalog.some((item) => item.id === explicitModel)) {
    openRouterCatalog.unshift({ id: explicitModel, label: explicitModel, efforts: [] });
  }

  const singleModel = (id) => [{ id, label: id, efforts: [] }];

  const candidates = [
    {
      env: "LLM_API_KEY",
      provider: explicitProvider || "openai-compatible",
      kind: kindFor(explicitProvider || "openai-compatible"),
      baseUrl: explicitBase || "https://api.openai.com/v1",
      model: explicitModel || "gpt-4o-mini",
      models: singleModel(explicitModel || "gpt-4o-mini"),
    },
    {
      env: "OPENAI_API_KEY",
      provider: "openai",
      kind: "openai",
      baseUrl: explicitBase || "https://api.openai.com/v1",
      model: explicitModel || "gpt-4o-mini",
      models: singleModel(explicitModel || "gpt-4o-mini"),
    },
    {
      env: "OPENROUTER_API_KEY",
      provider: "openrouter",
      kind: "openai",
      baseUrl: explicitBase || "https://openrouter.ai/api/v1",
      model: explicitModel || "openai/gpt-4o-mini",
      models: openRouterCatalog,
    },
    {
      env: "XAI_API_KEY",
      provider: "xai",
      kind: "openai",
      baseUrl: explicitBase || "https://api.x.ai/v1",
      model: explicitModel || "grok-3-mini",
      models: singleModel(explicitModel || "grok-3-mini"),
    },
    {
      env: "GROQ_API_KEY",
      provider: "groq",
      kind: "openai",
      baseUrl: explicitBase || "https://api.groq.com/openai/v1",
      model: explicitModel || "llama-3.3-70b-versatile",
      models: singleModel(explicitModel || "llama-3.3-70b-versatile"),
    },
    {
      env: "ANTHROPIC_API_KEY",
      provider: "anthropic",
      kind: "anthropic",
      baseUrl: "",
      model: explicitModel || "claude-3-5-haiku-latest",
      models: singleModel(explicitModel || "claude-3-5-haiku-latest"),
    },
    {
      env: "GEMINI_API_KEY",
      provider: "gemini",
      kind: "gemini",
      baseUrl: "",
      model: explicitModel || "gemini-2.5-flash",
      models: singleModel(explicitModel || "gemini-2.5-flash"),
    },
    {
      env: "GOOGLE_API_KEY",
      provider: "gemini",
      kind: "gemini",
      baseUrl: "",
      model: explicitModel || "gemini-2.5-flash",
      models: singleModel(explicitModel || "gemini-2.5-flash"),
    },
    {
      env: "AI_GATEWAY_API_KEY",
      provider: "vercel-ai-gateway",
      kind: "gateway",
      baseUrl: "",
      model: explicitModel || DEFAULT_MODEL,
      models: MODELS.map(({ id, label, efforts }) => ({ id, label, efforts })),
    },
    {
      env: "VERCEL_OIDC_TOKEN",
      provider: "vercel-ai-gateway",
      kind: "gateway",
      baseUrl: "",
      model: explicitModel || DEFAULT_MODEL,
      models: MODELS.map(({ id, label, efforts }) => ({ id, label, efforts })),
    },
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
  const config = { ...candidate, key: process.env[candidate.env], ready: true };
  if (startup.models.length) {
    config.models = startup.models;
    config.model = startup.models[0].id;
  }
  return config;
}

function kindFor(provider) {
  if (provider === "anthropic") return "anthropic";
  if (provider === "gemini") return "gemini";
  if (provider === "vercel-ai-gateway") return "gateway";
  return "openai";
}

function serveStatic(pathname, headOnly, res) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad request");
    return;
  }
  if (decoded.includes("\0")) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad request");
    return;
  }

  const relativePath = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const filePath = path.resolve(PUBLIC_DIR, relativePath);
  if (!filePath.startsWith(PUBLIC_PREFIX)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  fs.stat(filePath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    if (headOnly) {
      const ext = path.extname(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end();
      return;
    }
    fs.readFile(filePath, (readErr, data) => {
      if (readErr) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(data);
    });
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
