# Knowledge Browser

A local web app that feels like a cross between an LLM response and Wikipedia. Search a term, read a generated page, follow links or turn any selection into a new page, and use back/forward without regenerating pages you already opened.

The deployed app is locked with Vercel Authentication. Opening it requires a login to the `sgnewson` Vercel account. Page generation calls Vercel AI Gateway from a function, using the deployment's OIDC token. The browser never receives a model key.

## Start

Use Node.js 22.12.0 or newer and run `npm ci` before starting.

```bash
cd /home/scott/Work/knowledge-browser
node server.js --provider gateway
# or
node server.js --provider pi --model openai/gpt-4o-mini:low,medium,high
```

Then open [http://127.0.0.1:4312](http://127.0.0.1:4312).

Gateway mode reads `AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN` from the environment, `.env`, or `.env.local`. Pi mode runs the local `pi` command with tools disabled and does not persist a Pi session. Repeat `--model id:effort,effort` to fill the picker. The same list can be set with `KB_MODELS`, using a semicolon between models.

The model key stays on the server. The browser never receives it. Do not put the model key in client files or commit it.

## Browsing in multiple tabs

Ctrl-click, Cmd-click, middle-click, or use the browser’s link menu on an article link or history node. Each tab navigates independently, with its own Back/Forward history, selected variants, and scroll positions. The graph and generated pages are shared. **New Session** starts an empty graph with a fresh session ID in the current tab. Other tabs stay where they are. Use Back or reopen a bookmarked page URL to return to the old graph.

A bookmark like `/?s=<session>&n=<node>` opens that node. Non-default variants add `&v=<variant>`. An unexplored link uses a temporary `#open=…` fragment until the destination tab creates or finds the child. Rendering a link does not generate its page.

Sessions stay in this browser profile on this origin, not on the server. Older localStorage sessions migrate to IndexedDB when opened. Use HTTPS or localhost for Web Locks, which prevent duplicate generation when tabs open the same page together.

## Tests

Run `npm ci` and `npm test`. The browser tests use installed Google Chrome by default; set `CHROME_PATH` to use a different Chromium executable. Tests use simulated responses and need no model keys.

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

## Database migrations

Schema changes are managed with [node-pg-migrate](https://github.com/salsita/node-pg-migrate). Applied migrations are tracked in a `pgmigrations` table so they never re-run.

### Local

```bash
# Apply pending migrations (uses DATABASE_URL)
npm run migrate

# Create a new migration
npm run migrate:create -- add-some-column -j sql
```

### Vercel

In the project → Settings → Build & Deployment → Override the build command:

```bash
DATABASE_URL=$DATABASE_URL_UNPOOLED npx node-pg-migrate up
```

(or append `&& npm run build` if you have a real build step).

Use the **direct / unpooled** connection string for migrations (`DATABASE_URL_UNPOOLED`). Neon injects both; the pooled one is for the app at runtime.

The first migration (`migrations/20261221174446-initial-page-logs.sql`) creates the `page_logs` table.

## Page generation logging

Every successful or failed page generation on the deployed Vercel function is logged to the `page_logs` table when a Postgres connection string is present.

Stored fields: query, trail, length, model, effort, first_token_ms, last_token_ms, response size, blob_pathname (key to the markdown in Vercel Blob), and any error. The full markdown lives in Vercel Blob; only the pathname is kept in Postgres.

Connect a **private** Vercel Blob store to the project. The SDK uses `BLOB_STORE_ID` with Vercel OIDC or a `BLOB_READ_WRITE_TOKEN` for that store. A public store cannot accept private uploads. If an upload fails, the log row has a null `blob_pathname`.

The function waits for logging before sending the final event. If no database URL is set, it logs to the console without uploading Markdown.
