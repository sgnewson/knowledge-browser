# Knowledge Browser

A local web app that feels like a cross between an LLM response and Wikipedia. Search a term, read a generated page, follow links or turn any selection into a new page, and use back/forward without regenerating pages you already opened.

The deployed app is locked with Vercel Authentication. Opening it requires a login to the `sgnewson` Vercel account. Page generation calls Vercel AI Gateway from a function, using the deployment's OIDC token. The browser never receives a model key.

## Start

```bash
cd /home/scott/Work/knowledge-browser
export OPENAI_API_KEY=...   # or another supported key; see below
node server.js
```

Then open [http://127.0.0.1:4312](http://127.0.0.1:4312).

The model key stays on the server. The browser never receives it. Do not put the model key in client files.

## Model key

Set one of these environment variables before starting the server:

- `OPENAI_API_KEY`
- `OPENROUTER_API_KEY`
- `XAI_API_KEY`
- `GROQ_API_KEY`
- `ANTHROPIC_API_KEY`
- `GEMINI_API_KEY` or `GOOGLE_API_KEY`
- `LLM_API_KEY` (with optional `LLM_BASE_URL` and `LLM_MODEL` for an OpenAI-compatible endpoint)

You can also put the same names in a `.env` file in this folder.

Optional:

- `LLM_PROVIDER` — `openai`, `openrouter`, `xai`, `groq`, `anthropic`, `gemini`, or `openai-compatible`
- `LLM_MODEL`
- `LLM_BASE_URL`
- `PORT` (default `4312`)
- `HOST` (default `127.0.0.1`)

If no key is set, the app still starts and the interface works. Search will explain which variable to set.
