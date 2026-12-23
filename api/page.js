import { getVercelOidcToken } from "@vercel/oidc";
import { IncompletePageError } from "../lib/completion.js";
import { extractTitle, fullPrompt, generatePage, parsePageRequest } from "../lib/gateway.js";
import { logPageToDb } from "../lib/db.js";

export const config = {
  maxDuration: 120,
};

const encoder = new TextEncoder();

export async function POST(request) {
  const parsed = parsePageRequest(await readBody(request));
  if (parsed.error) {
    return Response.json({ error: parsed.error }, { status: parsed.status });
  }

  const abortController = new AbortController();
  if (request.signal) {
    if (request.signal.aborted) abortController.abort(request.signal.reason);
    else request.signal.addEventListener("abort", () => abortController.abort(request.signal.reason), { once: true });
  }
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      try {
        const token = process.env.AI_GATEWAY_API_KEY || (await getVercelOidcToken());
        if (!token) {
          send({ type: "error", error: "AI Gateway is not signed in on this deployment." });
          return;
        }
        const prompt = fullPrompt(parsed);
        send({ type: "prompt", prompt });
        const generated = await generatePage(
          token,
          parsed,
          (text) => {
            send({ type: "delta", text });
          },
          abortController.signal,
        );
        await logPage(parsed, generated.timing, null, generated.markdown);
        send({
          type: "done",
          title: extractTitle(generated.markdown) || parsed.query,
          markdown: generated.markdown,
          query: parsed.query,
          trail: parsed.trail,
          length: parsed.length,
          model: parsed.model,
          effort: parsed.effort,
          prompt,
        });
      } catch (err) {
        if (abortController.signal.aborted) return;
        const status = err?.status;
        await logPage(parsed, err?.timing, err instanceof Error ? err.message : "unknown");
        const error =
          status === 401 || status === 403
            ? "AI Gateway refused the deployment credential."
            : status === 402 || status === 429
              ? "AI Gateway could not run that query. Check the team credits or spend limit, then try again."
              : "The model could not generate this page. Try again.";
        send({ type: "error", error: err instanceof IncompletePageError ? err.message : error });
      } finally {
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // Stream was already cancelled or closed.
          }
        }
      }
    },
    cancel() {
      closed = true;
      abortController.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

async function logPage(parsed, timing, error, markdown) {
  const text = typeof markdown === "string" ? markdown : "";
  const entry = {
    operation: "knowledge-browser.page",
    query: parsed.query,
    trail: parsed.trail,
    length: parsed.length,
    model: parsed.model,
    effort: parsed.effort || null,
    responseChars: text.length,
    responseBytes: Buffer.byteLength(text),
    firstTokenMs: timing?.firstTokenMs ?? null,
    lastTokenMs: timing?.lastTokenMs ?? null,
    markdown: text || null,
    error: error || null,
  };
  if (error) {
    entry.error = error;
    console.error(JSON.stringify({ ...entry, markdown: undefined }));
  } else {
    console.log(JSON.stringify({ ...entry, markdown: undefined }));
  }
  // Await so the insert finishes before the function can freeze
  await logPageToDb(entry);
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}
