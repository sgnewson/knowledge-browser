-- Up Migration
-- Existing data can be discarded.

TRUNCATE TABLE page_logs;

ALTER TABLE page_logs DROP COLUMN IF EXISTS markdown;
ALTER TABLE page_logs ADD COLUMN IF NOT EXISTS blob_pathname text;

-- Down Migration
ALTER TABLE page_logs DROP COLUMN IF EXISTS blob_pathname;
ALTER TABLE page_logs ADD COLUMN IF NOT EXISTS markdown text;
