BEGIN;
ALTER TABLE ai_grading_runs ADD COLUMN scope text NOT NULL DEFAULT 'ONE'
  CHECK (scope IN ('ONE','SELECTED','ALL'));
ALTER TABLE ai_grading_items
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN available_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN lease_id uuid,
  ADD COLUMN lease_until timestamptz(3),
  ADD COLUMN failure text,
  ALTER COLUMN suggested DROP NOT NULL,
  DROP CONSTRAINT ai_item_state,
  ADD CONSTRAINT ai_item_state CHECK (
    (decision IN ('QUEUED','RUNNING','FAILED','CANCELLED','STALE') AND suggested IS NULL AND reviewed IS NULL AND published_at IS NULL)
    OR (decision IN ('READY','REJECTED','SUPERSEDED','DISCARDED') AND suggested IS NOT NULL AND published_at IS NULL)
    OR (decision='PUBLISHED' AND suggested IS NOT NULL AND reviewed IS NOT NULL AND published_at IS NOT NULL)),
  ADD CONSTRAINT ai_item_lease CHECK (
    (decision='RUNNING' AND lease_id IS NOT NULL AND lease_until IS NOT NULL)
    OR (decision<>'RUNNING' AND lease_id IS NULL AND lease_until IS NULL));
CREATE UNIQUE INDEX ai_item_active_result ON ai_grading_items(result_id) WHERE decision IN ('QUEUED','RUNNING');
CREATE INDEX ai_item_queue ON ai_grading_items(available_at,created_at) WHERE decision IN ('QUEUED','RUNNING');
COMMIT;
