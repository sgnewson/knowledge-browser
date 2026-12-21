-- Up Migration

CREATE TABLE IF NOT EXISTS page_logs (
  id              bigserial PRIMARY KEY,
  created_at      timestamptz DEFAULT now(),
  query           text NOT NULL,
  trail           jsonb,
  length          text,
  model           text,
  effort          text,
  first_token_ms  integer,
  last_token_ms   integer,
  response_chars  integer,
  response_bytes  integer,
  markdown        text,
  error           text
);

CREATE INDEX IF NOT EXISTS page_logs_created_at_idx ON page_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS page_logs_model_effort_idx ON page_logs (model, effort);

-- Down Migration

DROP TABLE IF EXISTS page_logs;
