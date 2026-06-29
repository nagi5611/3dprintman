-- Add title column for public calendar display
ALTER TABLE reservations ADD COLUMN title TEXT NOT NULL DEFAULT '予約';
