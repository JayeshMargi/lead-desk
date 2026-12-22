-- Repairs migration 003, whose UPDATE had the condition backwards (IS NOT NULL) and copied nothing.
-- Only notes that still have no content are filled in; notes saved since 003 are left alone.
UPDATE notes SET content = body WHERE content IS NULL;
