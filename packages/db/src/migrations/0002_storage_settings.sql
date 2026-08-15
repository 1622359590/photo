CREATE TABLE storage_settings (
  id uuid PRIMARY KEY,
  singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  region text NOT NULL,
  endpoint text NOT NULL,
  bucket text NOT NULL,
  public_domain text,
  access_key_id text NOT NULL,
  secret_nonce bytea NOT NULL,
  secret_ciphertext bytea NOT NULL,
  secret_auth_tag bytea NOT NULL,
  max_file_bytes bigint NOT NULL CHECK (max_file_bytes > 0),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
