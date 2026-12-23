import assert from "node:assert/strict";
import test from "node:test";
import { checkOpenAIFinish, IncompletePageError, readPageStream } from "../lib/completion.js";

function stream(...events) {
  const body = events.map(event => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\r\n\r\n`).join("");
  return new Response(body);
}

const delta = { choices: [{ delta: { content: "# Topic" } }] };
const limit = { choices: [{ finish_reason: "length" }] };

test("OpenAI and gateway require a complete, successful stream", async () => {
  const deltas = [];
  const response = stream(delta, { choices: [{ finish_reason: "stop" }] }, "[DONE]");
  assert.equal(await readPageStream(response, "openai", text => deltas.push(text)), "# Topic");
  assert.deepEqual(deltas, ["# Topic"]);
  for (const tail of [[], [limit, "[DONE]"], [{ error: { message: "failed" } }, "[DONE]"], ["{broken", "[DONE]"]]) {
    await assert.rejects(readPageStream(stream(delta, ...tail), "openai"), IncompletePageError);
  }
  assert.throws(() => checkOpenAIFinish(limit), /token limit/);
});

test("Anthropic requires message_stop and rejects max_tokens and stream errors", async () => {
  const text = { type: "content_block_delta", delta: { type: "text_delta", text: "# Topic" } };
  const stop = { type: "message_stop" };
  assert.equal(await readPageStream(stream(text, stop), "anthropic"), "# Topic");
  await assert.rejects(readPageStream(stream(text), "anthropic"), IncompletePageError);
  await assert.rejects(readPageStream(stream(text, { type: "error" }, stop), "anthropic"), IncompletePageError);
  const capped = { type: "message_delta", delta: { stop_reason: "max_tokens" } };
  await assert.rejects(readPageStream(stream(text, capped, stop), "anthropic"), /token limit/);
});

test("Gemini requires STOP and still reads text from the final event", async () => {
  const chunk = finishReason => ({ candidates: [{ content: { parts: [{ text: "abc" }] }, finishReason }] });
  assert.equal(await readPageStream(stream(chunk(), chunk("STOP")), "gemini"), "abcabc");
  await assert.rejects(readPageStream(stream(chunk()), "gemini"), IncompletePageError);
  await assert.rejects(readPageStream(stream(chunk(), chunk("MAX_TOKENS")), "gemini"), /token limit/);
});
