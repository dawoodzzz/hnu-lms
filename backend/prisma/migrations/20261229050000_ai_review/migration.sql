BEGIN;
CREATE UNIQUE INDEX submission_revisions_id_result_id_key ON submission_revisions(id,result_id);

CREATE TABLE ai_grading_guides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  assessment_id uuid NOT NULL REFERENCES assessments(id) ON DELETE CASCADE ON UPDATE RESTRICT,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  version integer NOT NULL,
  instructions text NOT NULL,
  questions jsonb NOT NULL,
  maximum decimal(9,3) NOT NULL,
  file_key text, file_name text, file_size integer,
  CONSTRAINT guide_valid CHECK (version>0 AND maximum>0 AND jsonb_typeof(questions)='array' AND jsonb_array_length(questions)>0),
  CONSTRAINT guide_pdf CHECK ((file_key IS NULL AND file_name IS NULL AND file_size IS NULL)
    OR (file_key IS NOT NULL AND file_name IS NOT NULL AND file_size IS NOT NULL AND file_size>0))
);
CREATE UNIQUE INDEX ai_grading_guides_assessment_id_author_id_version_key ON ai_grading_guides(assessment_id,author_id,version);
CREATE INDEX ai_grading_guides_author_id_idx ON ai_grading_guides(author_id);
CREATE INDEX ai_grading_guides_file_key_idx ON ai_grading_guides(file_key);

CREATE TABLE ai_grading_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  guide_id uuid NOT NULL REFERENCES ai_grading_guides(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  doctor_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  request_key uuid NOT NULL,
  model text NOT NULL
);
CREATE UNIQUE INDEX ai_grading_runs_doctor_id_request_key_key ON ai_grading_runs(doctor_id,request_key);
CREATE INDEX ai_grading_runs_guide_id_idx ON ai_grading_runs(guide_id);

CREATE TABLE ai_grading_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  run_id uuid NOT NULL REFERENCES ai_grading_runs(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  result_id uuid NOT NULL REFERENCES assessment_results(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  submission_id uuid NOT NULL,
  result_revision integer NOT NULL,
  breakdown jsonb NOT NULL,
  suggested decimal(9,3) NOT NULL,
  reviewed decimal(9,3),
  decision text NOT NULL DEFAULT 'READY',
  revision integer NOT NULL DEFAULT 1,
  published_at timestamptz(3),
  FOREIGN KEY (submission_id,result_id) REFERENCES submission_revisions(id,result_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ai_item_valid CHECK (result_revision>=0 AND revision>0 AND jsonb_typeof(breakdown)='array'),
  CONSTRAINT ai_score_valid CHECK (suggested>=0 AND (reviewed IS NULL OR reviewed>=0)),
  CONSTRAINT ai_item_state CHECK ((decision IN ('READY','REJECTED') AND published_at IS NULL)
    OR (decision='PUBLISHED' AND reviewed IS NOT NULL AND published_at IS NOT NULL))
);
CREATE UNIQUE INDEX ai_grading_items_run_id_result_id_key ON ai_grading_items(run_id,result_id);
CREATE INDEX ai_grading_items_result_id_created_at_idx ON ai_grading_items(result_id,created_at);
CREATE INDEX ai_grading_items_submission_id_result_id_idx ON ai_grading_items(submission_id,result_id);
COMMIT;
