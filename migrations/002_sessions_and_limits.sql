CREATE TABLE IF NOT EXISTS raabta_sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS raabta_sessions_expiry ON raabta_sessions (expires_at);
CREATE TABLE IF NOT EXISTS raabta_rate_limits (
  bucket_key text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS raabta_rate_limits_expiry ON raabta_rate_limits (expires_at);
