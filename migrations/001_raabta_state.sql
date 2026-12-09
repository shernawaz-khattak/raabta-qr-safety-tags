-- Vercel/Neon persistence for the early 50-account launch.
-- The application stores its existing relational workflow as one JSONB state row
-- and serializes writes with SELECT ... FOR UPDATE.
CREATE TABLE IF NOT EXISTS raabta_state (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  data JSONB NOT NULL
);
