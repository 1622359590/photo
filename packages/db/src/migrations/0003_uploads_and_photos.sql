CREATE TABLE upload_tokens (
  event_id uuid PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  rotated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TYPE photo_status AS ENUM ('uploaded', 'processing', 'published', 'failed', 'hidden');

CREATE TABLE photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  original_key text NOT NULL UNIQUE,
  original_name text NOT NULL,
  original_content_type text NOT NULL,
  original_size_bytes bigint NOT NULL CHECK (original_size_bytes > 0),
  width integer,
  height integer,
  thumbnail_key text,
  display_key text,
  status photo_status NOT NULL DEFAULT 'uploaded',
  safe_error text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX photos_event_created_at_idx ON photos(event_id, created_at DESC, id DESC);

CREATE TYPE media_job_status AS ENUM ('queued', 'processing', 'completed', 'failed');

CREATE TABLE media_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id uuid NOT NULL UNIQUE REFERENCES photos(id) ON DELETE CASCADE,
  status media_job_status NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_owner text,
  lease_expires_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
