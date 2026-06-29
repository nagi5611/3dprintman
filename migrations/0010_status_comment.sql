-- Admin comment shown with reservation status (e.g. failure reason)
ALTER TABLE reservations ADD COLUMN status_comment TEXT;
