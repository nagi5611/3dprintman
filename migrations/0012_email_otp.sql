-- Email OTP challenges for passwordless login/signup
CREATE TABLE IF NOT EXISTS email_otp_challenges (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('login', 'signup')),
  homeroom TEXT,
  student_number INTEGER,
  student_name TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_otp_email ON email_otp_challenges(email);
