-- One lead per form submission. Duplicates that already exist are kept (no data is deleted):
-- only the later copies lose their submission_id so the unique index can be created.
UPDATE leads SET submission_id = NULL
WHERE submission_id IS NOT NULL
  AND id NOT IN (SELECT MIN(id) FROM leads WHERE submission_id IS NOT NULL GROUP BY submission_id);

CREATE UNIQUE INDEX idx_leads_submission_id ON leads(submission_id) WHERE submission_id IS NOT NULL;
