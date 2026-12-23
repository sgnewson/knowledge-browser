import { spawn, spawnSync } from "node:child_process";
import { IncompletePageError } from "./completion.js";
import { LENGTHS, SYSTEM_PROMPT, buildUserPrompt, stripFence } from "./gateway.js";

const EFFORTS = new Set(["none", "off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export function printDevHelp() {
  console.log(`Usage: node server.js [--provider gateway|pi] [--model id[:effort,effort]]...

  --provider gateway   Use Vercel AI Gateway. Set AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN.
  --provider pi        Generate pages with the local pi command.
  --model              Repeat to set the picker. Efforts follow a colon.
  --models             Semicolon-separated model specs.
  --pi <bin>           Pi executable. Default: pi

Environment: KB_PROVIDER, KB_MODELS, KB_PI. Do not commit keys.

  node server.js --provider pi --model openai/gpt-4o-mini:low,medium,high
  node server.js --provider gateway --model google/gemini-2.5-flash:none,low,high
`);
}

export function parseStartup(argv, env = process.env) {
  const startup = {
    help: false,
    provider: (env.KB_PROVIDER || "").trim().toLowerCase(),
    piBin: (env.KB_PI || "pi").trim() || "pi",
    modelSpecs: [],
  };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      startup.help = true;
    } else if (arg === "--provider") {
      startup.provider = requiredValue(args, ++i, arg);
    } else if (arg.startsWith("--provider=")) {
      startup.provider = arg.slice("--provider=".length);
    } else if (arg === "--model") {
      startup.modelSpecs.push(requiredValue(args, ++i, arg));
    } else if (arg.startsWith("--model=")) {
      startup.modelSpecs.push(arg.slice("--model=".length));
    } else if (arg === "--models") {
      startup.modelSpecs.push(...splitModels(requiredValue(args, ++i, arg)));
    } else if (arg.startsWith("--models=")) {
      startup.modelSpecs.push(...splitModels(arg.slice("--models=".length)));
    } else if (arg === "--pi") {
      startup.piBin = requiredValue(args, ++i, arg);
    } else if (arg.startsWith("--pi=")) {
      startup.piBin = arg.slice("--pi=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  startup.provider = startup.provider.trim().toLowerCase();
  if (!startup.modelSpecs.length && env.KB_MODELS) startup.modelSpecs = splitModels(env.KB_MODELS);
  if (startup.provider && startup.provider !== "gateway" && startup.provider !== "pi") {
    throw new Error("Provider must be gateway or pi.");
  }
  startup.models = startup.modelSpecs.map(parseModelSpec);
  return startup;
}

export function parseModelSpec(spec) {
  const trimmed = String(spec || "").trim();
  if (!trimmed) throw new Error("A model id is required.");
  const split = trimmed.match(/^(.*):([A-Za-z0-9,|]+)$/);
  if (!split) return { id: trimmed, label: trimmed, efforts: [], temperature: true };
  const efforts = split[2].split(/[,|]/).map((item) => item.trim()).filter(Boolean);
  if (!efforts.length || efforts.some((effort) => !EFFORTS.has(effort))) {
    return { id: trimmed, label: trimmed, efforts: [], temperature: true };
  }
  return { id: split[1], label: split[1], efforts, temperature: true };
}

export function piReady(bin) {
  const result = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 8000 });
  return result.status === 0;
}

export function generatePiPage({ bin, model, effort, query, trail, length, context, onDelta, signal }) {
  const lengthInfo = LENGTHS[length] || LENGTHS.medium;
  const userPrompt = buildUserPrompt(query, trail, length, context);
  const args = [
    "--mode", "json",
    "--print",
    "--no-tools",
    "--no-session",
    "--no-mcp",
    "--system-prompt", SYSTEM_PROMPT,
    "--model", model,
  ];
  const thinking = piThinking(effort);
  if (thinking) args.push("--thinking", thinking);
  args.push("--", userPrompt);

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let text = "";
    let stopReason;
    let settled = false;
    const timer = setTimeout(() => finish(new Error("Pi timed out.")), lengthInfo.timeoutMs);

    const onAbort = () => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 1000).unref?.();
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      const lines = stdout.split("\n");
      stdout = lines.pop() || "";
      for (const line of lines) consume(line);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      if (stdout) consume(stdout);
      if (signal?.aborted) return finish(new Error("aborted"));
      if (code !== 0 && !text) return finish(new Error(safeError(stderr) || `pi exited ${code}`));
      if (code !== 0 || stopReason !== "stop" || !text.trim()) return finish(new IncompletePageError(stopReason));
      finish(null, stripFence(text));
    });

    function consume(line) {
      const trimmed = line.trim();
      if (!trimmed) return;
      let event;
      try {
        event = JSON.parse(trimmed);
      } catch {
        return;
      }
      const update = event?.assistantMessageEvent;
      if (event?.type === "message_update" && update?.type === "text_delta" && typeof update.delta === "string" && update.delta) {
        text += update.delta;
        if (onDelta) onDelta(update.delta);
      }
      if (event?.type === "message_end" && event.message?.role === "assistant") {
        stopReason = event.message.stopReason;
        const finalText = textFromMessage(event.message);
        if (finalText) text = finalText;
      }
    }

    function finish(err, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve(value || "");
    }
  });
}

function piThinking(effort) {
  if (!effort || effort === "none" || effort === "off") return effort ? "off" : "";
  return effort;
}

function textFromMessage(message) {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}

function safeError(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => !/(api[_-]?key|token|secret|authorization|bearer)/i.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

function splitModels(value) {
  return String(value || "").split(";").map((item) => item.trim()).filter(Boolean);
}

function requiredValue(args, index, flag) {
  const value = args[index];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value.`);
  return value;
}
