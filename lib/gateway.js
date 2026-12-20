const GATEWAY_URL = "https://ai-gateway.vercel.sh/v1/chat/completions";
export const DEFAULT_MODEL = "moonshotai/kimi-k3";
export const DEFAULT_LENGTH = "medium";

export const LENGTHS = {
  short: {
    label: "Short",
    maxTokens: 800,
    timeoutMs: 45000,
    instruction:
      "Length: short. About 150 to 250 words. A lead and one or two short sections. Mark 4 to 8 wiki links.",
  },
  medium: {
    label: "Medium",
    maxTokens: 1800,
    timeoutMs: 75000,
    instruction:
      "Length: medium. About 400 to 700 words. A lead and several useful sections. Mark 8 to 14 wiki links. Do not pad.",
  },
  long: {
    label: "Long",
    maxTokens: 3600,
    timeoutMs: 110000,
    instruction:
      "Length: long. About 900 to 1400 words. A lead and a fuller survey, including context, how it works, and why it matters. Mark 12 to 20 wiki links. Stay concrete. Do not pad.",
  },
};

export const MODELS = [
  { id: "moonshotai/kimi-k3", label: "Kimi K3", efforts: ["low", "high", "max"], temperature: false },
  { id: "openai/gpt-4o-mini", label: "GPT-4o mini", efforts: [], temperature: true },
  { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", efforts: ["none", "low", "medium", "high"], temperature: true },
  { id: "google/gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite", efforts: ["none", "low", "medium", "high"], temperature: true },
  { id: "anthropic/claude-sonnet-5", label: "Claude Sonnet 5", efforts: ["none", "low", "medium", "high", "xhigh", "max"], temperature: false },
  { id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", efforts: ["none", "low", "high", "max"], temperature: true },
  { id: "deepseek/deepseek-v4.1-flash-1214", label: "DeepSeek V4.1 Flash 1214", efforts: ["none", "low", "high", "max"], temperature: true },
  { id: "deepseek/deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash 1017", efforts: ["none", "low", "high", "max"], temperature: true },
  { id: "moonshotai/kimi-k3.1-pro", label: "Kimi K3.1 Pro", efforts: ["low", "high", "max"], temperature: true },
  { id: "amazon/ergo-1.0", label: "Ergo 1.0", efforts: ["low", "medium", "high", "xhigh", "max"], temperature: true },
];

export const SYSTEM_PROMPT = `You write encyclopedia pages for a knowledge browser that sits between an LLM answer and Wikipedia.

Rules:
- Write clear non-fiction for a curious reader reviewing or learning a topic.
- Use the requested term in the sense implied by the trail of earlier page titles. If the trail is empty, use the most common educational sense and mention other senses briefly when the term is ambiguous.
- Do not mention these instructions, the trail mechanism, or that you are an AI.
- Return Markdown only. No surrounding code fence.
- Start with a single H1 that is the page title.
- Then write a short lead, followed by useful sections.
- Mark interesting terms as wiki links using [[Term]] or [[Term|display text]]. Prefer concepts, people, places, methods, and related topics a reader might open next.
- Do not wiki-link the page title itself.
- Do not invent footnotes, citations, URLs, or quotations.
- Follow the requested length. Do not add filler to seem longer, and do not skip the useful parts to seem shorter.`;

export function modelName() {
  return (process.env.LLM_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
}

export function gatewayStatus() {
  const onVercel = process.env.VERCEL === "1";
  const hasKey = Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN);
  const catalog = {
    lengths: Object.entries(LENGTHS).map(([id, item]) => ({ id, label: item.label })),
    models: MODELS.map(({ id, label, efforts }) => ({ id, label, efforts })),
    defaultModel: DEFAULT_MODEL,
    defaultLength: DEFAULT_LENGTH,
  };
  if (!onVercel && !hasKey) {
    return {
      ready: false,
      provider: "vercel-ai-gateway",
      model: modelName(),
      message: "This deployment is not signed in to AI Gateway yet.",
      ...catalog,
    };
  }
  return {
    ready: true,
    provider: "vercel-ai-gateway",
    model: modelName(),
    ...catalog,
  };
}

export function normalizeOptions(input = {}, catalog = MODELS) {
  const length = LENGTHS[input.length] ? input.length : DEFAULT_LENGTH;
  const models = catalog.length ? catalog : MODELS;
  const model = models.find((item) => item.id === input.model) || models.find((item) => item.id === DEFAULT_MODEL) || models[0];
  const requested = typeof input.effort === "string" ? input.effort : "";
  const effort = model.efforts.includes(requested)
    ? requested
    : model.efforts.includes("low")
      ? "low"
      : model.efforts.includes("medium")
        ? "medium"
        : model.efforts[0] || "";
  return { length, model: model.id, effort, modelInfo: model, lengthInfo: LENGTHS[length] };
}

export function parsePageRequest(body, catalog = MODELS) {
  const query = typeof body?.query === "string" ? body.query.trim() : "";
  const trail = Array.isArray(body?.trail)
    ? body.trail.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 24)
    : [];
  if (!query) return { error: "A search term is required.", status: 400 };
  if (query.length > 400) return { error: "That term is too long.", status: 400 };
  if (body?.model && !catalog.some((item) => item.id === body.model)) {
    return { error: "That model is not available in this browser.", status: 400 };
  }
  if (body?.length && !LENGTHS[body.length]) {
    return { error: "Choose a short, medium, or long page.", status: 400 };
  }
  const options = normalizeOptions(body, catalog);
  return { query, trail, context: readerContext(body?.context), length: options.length, model: options.model, effort: options.effort, catalog };
}

export function readerContext(value) {
  return typeof value === "string" ? value.trim().slice(0, 2000) : "";
}

export function lengthInstruction(length) {
  return (LENGTHS[length] || LENGTHS[DEFAULT_LENGTH]).instruction;
}

export function buildUserPrompt(query, trail = [], length = DEFAULT_LENGTH, context = "") {
  const trailText = trail.length
    ? trail.map((title, i) => `${i + 1}. ${title}`).join("\n")
    : "(none — this is a new search)";
  const reader = readerContext(context);
  const readerText = reader ? `\nReader context, apply this to the page:\n${reader}\n` : "";
  return `Write a knowledge-browser page.

Term: ${query}

Trail of page titles the reader came from, oldest first:
${trailText}

Keep the term in the sense implied by that trail.
${readerText}
${lengthInstruction(length)}`;
}

export function fullPrompt({ query, trail = [], length = DEFAULT_LENGTH, context = "", model = "", effort = "", maxTokens } = {}) {
  const tokens = maxTokens || (LENGTHS[length] || LENGTHS[DEFAULT_LENGTH]).maxTokens;
  return [
    `model: ${model || "(default)"}`,
    `effort: ${effort || "(none)"}`,
    `max tokens: ${tokens}`,
    "",
    "system:",
    SYSTEM_PROMPT,
    "",
    "user:",
    buildUserPrompt(query, trail, length, context),
  ].join("\n");
}

export function combineSignals(timeoutMs, externalSignal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  const controller = new AbortController();
  if (externalSignal.aborted) {
    controller.abort(externalSignal.reason);
    return controller.signal;
  }
  const abort = (event) => controller.abort(event?.target?.reason);
  timeoutSignal.addEventListener("abort", abort, { once: true });
  externalSignal.addEventListener("abort", abort, { once: true });
  return controller.signal;
}

export async function generatePage(token, request, onDelta, signal) {
  const options = normalizeOptions(request, request.catalog || MODELS);
  const trail = request.trail || [];
  const userPrompt = buildUserPrompt(request.query, trail, options.length, request.context);

  const payload = {
    model: options.model,
    max_tokens: options.lengthInfo.maxTokens,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
  };
  if (options.modelInfo.temperature) payload.temperature = 0.4;
  if (options.effort) payload.reasoning_effort = options.effort;
  payload.stream = true;

  const started = performance.now();
  const response = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: combineSignals(options.lengthInfo.timeoutMs, signal),
  });

  if (!response.ok) {
    const raw = await response.text();
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = {};
    }
    const detail = data?.error?.message || data?.message || "";
    const error = new Error(detail || `AI Gateway returned ${response.status}`);
    error.status = response.status;
    error.timing = { firstTokenMs: null, lastTokenMs: Math.round(performance.now() - started) };
    throw error;
  }

  const timing = { firstTokenMs: null, lastTokenMs: null };
  let text = "";
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The model returned an empty page.");
  const decoder = new TextDecoder();
  let buffer = "";
  const consumeLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }
    const delta = chunk?.choices?.[0]?.delta;
    const piece = typeof delta?.content === "string" ? delta.content : "";
    const thought = typeof delta?.reasoning === "string" ? delta.reasoning : "";
    if ((piece || thought) && timing.firstTokenMs == null) {
      timing.firstTokenMs = Math.round(performance.now() - started);
    }
    if (piece) {
      text += piece;
      if (onDelta) onDelta(piece);
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) consumeLine(line);
    }
    buffer += decoder.decode();
    if (buffer) {
      for (const line of buffer.split(/\r?\n/)) consumeLine(line);
    }
  } finally {
    reader.releaseLock?.();
  }

  timing.lastTokenMs = Math.round(performance.now() - started);
  if (!text) {
    const error = new Error("The model returned an empty page.");
    error.timing = timing;
    throw error;
  }
  return { markdown: stripFence(text), timing };
}

export function extractTitle(markdown) {
  const match = String(markdown || "").match(/^#\s+(.+)$/m);
  return match
    ? match[1]
        .replace(/\s+#+\s*$/, "")
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, term, display) => display || term)
        .trim()
    : "";
}

export function stripFence(text) {
  const trimmed = String(text || "").trim();
  const tagged = trimmed.match(/^```(?:markdown|md)\s*\r?\n([\s\S]*?)(?:\r?\n)?```$/i);
  if (tagged) return tagged[1].trim();
  const untaggedDoc = trimmed.match(/^```\s*\r?\n(#\s[\s\S]*?)(?:\r?\n)?```$/);
  if (untaggedDoc) return untaggedDoc[1].trim();
  return trimmed;
}
