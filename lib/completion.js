export class IncompletePageError extends Error {
  constructor(reason) {
    const limited = ["length", "max_tokens", "MAX_TOKENS", "model_context_window_exceeded"].includes(reason);
    super(limited
      ? "The model reached its token limit. Try a shorter page or lower effort."
      : "Generation stopped before the page was complete. Try regenerating.");
  }
}

export function checkOpenAIFinish(data) {
  const reason = data?.choices?.[0]?.finish_reason;
  if (data?.error || (reason != null && reason !== "stop")) throw new IncompletePageError(reason);
}

// Each provider sends one JSON object per data line. A clean EOF alone does not
// mean the model finished: the provider must signal completion explicitly.
export async function readPageStream(response, provider, onDelta, onFirstToken) {
  if (!response.body) throw new IncompletePageError();
  let complete = false;
  let text = "";
  let firstToken = true;

  function consume(line) {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data) return;
    if (data === "[DONE]") {
      if (provider === "openai") complete = true;
      return;
    }
    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new IncompletePageError();
    }
    if (chunk.error || chunk.type === "error") throw new IncompletePageError();

    let piece;
    if (provider === "anthropic") {
      const reason = chunk.delta?.stop_reason;
      if (reason != null && reason !== "end_turn" && reason !== "stop_sequence") {
        throw new IncompletePageError(reason);
      }
      if (chunk.type === "message_stop") complete = true;
      if (chunk.type === "content_block_delta" && chunk.delta?.type === "text_delta") piece = chunk.delta.text;
    } else if (provider === "gemini") {
      const candidate = chunk.candidates?.[0];
      const reason = candidate?.finishReason;
      if (reason != null && reason !== "STOP") throw new IncompletePageError(reason);
      if (reason === "STOP") complete = true;
      piece = candidate?.content?.parts?.map((part) => part.text || "").join("");
    } else {
      checkOpenAIFinish(chunk);
      piece = chunk.choices?.[0]?.delta?.content;
    }
    if (firstToken && (piece || chunk.choices?.[0]?.delta?.reasoning)) {
      firstToken = false;
      onFirstToken?.();
    }
    if (typeof piece === "string" && piece) {
      text += piece;
      onDelta?.(piece);
    }
  }

  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of response.body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) consume(line.trim());
  }
  buffer += decoder.decode();
  if (buffer) consume(buffer.trim());
  if (!complete || !text.trim()) throw new IncompletePageError();
  return text;
}
