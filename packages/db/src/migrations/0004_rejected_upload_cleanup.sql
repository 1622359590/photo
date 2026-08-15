CREATE TYPE rejected_upload_cleanup_status AS ENUM ('queued', 'processing', 'completed');

CREATE TABLE rejected_upload_cleanups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  object_key text NOT NULL UNIQUE,
  storage_settings_id uuid NOT NULL REFERENCES storage_settings(id) ON DELETE RESTRICT,
  status rejected_upload_cleanup_status NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_owner text,
  lease_expires_at timestamptz,
  last_error text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX rejected_upload_cleanups_ready_idx
  ON rejected_upload_cleanups(status, available_at, lease_expires_at);
