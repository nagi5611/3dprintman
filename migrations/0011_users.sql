-- End-user accounts (email or OAuth)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  provider TEXT NOT NULL CHECK (provider IN ('email', 'google', 'microsoft')),
  provider_sub TEXT,
  homeroom TEXT,
  student_number INTEGER,
  student_name TEXT,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_sub
  ON users(provider, provider_sub)
  WHERE provider_sub IS NOT NULL;

ALTER TABLE reservations ADD COLUMN user_id TEXT;
CREATE INDEX IF NOT EXISTS idx_reservations_user_id ON reservations(user_id);
