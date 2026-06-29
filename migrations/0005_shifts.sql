-- members: shift calendar color (0-7)
ALTER TABLE members ADD COLUMN color_index INTEGER NOT NULL DEFAULT 0;

-- member_availability: dates a member can take print duty
CREATE TABLE IF NOT EXISTS member_availability (
  member_id TEXT NOT NULL,
  date TEXT NOT NULL,
  PRIMARY KEY (member_id, date),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_member_availability_date ON member_availability(date);
