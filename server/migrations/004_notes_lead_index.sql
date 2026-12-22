-- Notes are looked up by lead (lead list counts, lead detail). Without this index each lookup scans every note.
CREATE INDEX idx_notes_lead_id ON notes(lead_id);
