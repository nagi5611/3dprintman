-- print_notes: printing instructions from requester
ALTER TABLE reservations ADD COLUMN print_notes TEXT;

-- print_staff_member_id: assigned printer (references members)
ALTER TABLE reservations ADD COLUMN print_staff_member_id TEXT;

-- members: club members who can be assigned as print staff
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  homeroom TEXT NOT NULL,
  student_number INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_members_homeroom_number ON members(homeroom, student_number);
