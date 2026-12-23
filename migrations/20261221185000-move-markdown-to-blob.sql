-- Up Migration
-- Keep existing rows and their inline Markdown. New pages use private Blob paths.
ALTER TABLE page_logs ADD COLUMN IF NOT EXISTS blob_pathname text;

-- Down Migration
ALTER TABLE page_logs DROP COLUMN IF EXISTS blob_pathname;
