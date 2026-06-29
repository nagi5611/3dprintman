-- Migrate status flow: applied (申請中) -> accepted (受領済み) -> printing -> delivered
UPDATE reservations SET status = 'applied' WHERE status = 'pending';

CREATE TABLE reservations_new (
  id TEXT PRIMARY KEY,
  grade INTEGER NOT NULL,
  homeroom TEXT NOT NULL,
  student_number INTEGER NOT NULL,
  student_name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '予約',
  purpose TEXT NOT NULL CHECK (purpose IN ('ss_s_tan', 'club', 'other')),
  purpose_other TEXT,
  summary TEXT NOT NULL,
  print_notes TEXT,
  print_scale TEXT NOT NULL CHECK (print_scale IN ('small', 'medium', 'large')),
  desired_date TEXT NOT NULL,
  stl_r2_key TEXT NOT NULL,
  stl_filename TEXT NOT NULL,
  stl_size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'accepted', 'printing', 'delivered', 'cancelled')),
  print_staff TEXT,
  print_staff_member_id TEXT,
  delivery_staff TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO reservations_new (
  id, grade, homeroom, student_number, student_name, title,
  purpose, purpose_other, summary, print_notes, print_scale, desired_date,
  stl_r2_key, stl_filename, stl_size_bytes, status,
  print_staff, print_staff_member_id, delivery_staff, created_at
)
SELECT
  id, grade, homeroom, student_number, student_name, title,
  purpose, purpose_other, summary, print_notes, print_scale, desired_date,
  stl_r2_key, stl_filename, stl_size_bytes, status,
  print_staff, print_staff_member_id, delivery_staff, created_at
FROM reservations;

DROP TABLE reservations;
ALTER TABLE reservations_new RENAME TO reservations;

CREATE INDEX IF NOT EXISTS idx_reservations_desired_date ON reservations(desired_date);
CREATE INDEX IF NOT EXISTS idx_reservations_status ON reservations(status);
