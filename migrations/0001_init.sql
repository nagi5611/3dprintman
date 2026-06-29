-- reservations: 3D print reservation records
CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  grade INTEGER NOT NULL,
  class_name TEXT NOT NULL,
  student_number INTEGER NOT NULL,
  student_name TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('ss_s_tan', 'club', 'other')),
  purpose_other TEXT,
  summary TEXT NOT NULL,
  print_scale TEXT NOT NULL CHECK (print_scale IN ('small', 'medium', 'large')),
  desired_date TEXT NOT NULL,
  stl_r2_key TEXT NOT NULL,
  stl_filename TEXT NOT NULL,
  stl_size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'printing', 'delivered', 'cancelled')),
  print_staff TEXT,
  delivery_staff TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_reservations_desired_date ON reservations(desired_date);
CREATE INDEX IF NOT EXISTS idx_reservations_status ON reservations(status);

-- upload_sessions: multipart upload state
CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  upload_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  total_size INTEGER NOT NULL,
  part_size INTEGER NOT NULL,
  parts_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'aborted')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
