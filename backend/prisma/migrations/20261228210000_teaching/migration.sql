ALTER TYPE question_kind ADD VALUE IF NOT EXISTS 'multiple_choice';
ALTER TABLE offerings ADD COLUMN grading_state text NOT NULL DEFAULT 'DRAFT',
 ADD COLUMN grading_revision integer NOT NULL DEFAULT 0,
 ADD CONSTRAINT grading_lifecycle CHECK (grading_state IN ('DRAFT','PUBLISHED','FROZEN') AND grading_revision>=0);
UPDATE offerings o SET grading_state=CASE WHEN EXISTS(SELECT 1 FROM assessments a JOIN assessment_results r ON r.assessment_id=a.id WHERE a.offering_id=o.id) THEN 'FROZEN' ELSE 'PUBLISHED' END
WHERE EXISTS(SELECT 1 FROM assessments a WHERE a.offering_id=o.id AND a.published_at IS NOT NULL);
ALTER TABLE assessment_results ADD COLUMN deadline_at timestamptz(3), ADD COLUMN revision integer NOT NULL DEFAULT 0,
 ADD CONSTRAINT attempt_bounds CHECK (revision>=0 AND (deadline_at IS NULL OR (started_at IS NOT NULL AND deadline_at>=started_at)));
CREATE INDEX active_quiz_deadlines ON assessment_results(deadline_at) WHERE submitted_at IS NULL AND deadline_at IS NOT NULL;
ALTER TABLE quiz_questions ADD COLUMN choices text[] NOT NULL DEFAULT '{}';
ALTER TABLE course_posts ADD COLUMN locked boolean NOT NULL DEFAULT false, ADD COLUMN hidden boolean NOT NULL DEFAULT false;
CREATE TABLE submission_revisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz(3) NOT NULL DEFAULT now(),
 result_id uuid NOT NULL REFERENCES assessment_results(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 request_key uuid NOT NULL UNIQUE, version integer NOT NULL, response text, file_key text, file_name text, file_type text, file_size integer,
 UNIQUE(result_id,version),
 CONSTRAINT submission_contents CHECK (version>0 AND (nullif(trim(response),'') IS NOT NULL OR file_key IS NOT NULL)
 AND num_nonnulls(file_key,file_name,file_type,file_size) IN (0,4) AND file_size>0)
);
CREATE TABLE teaching_reads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz(3) NOT NULL DEFAULT now(),
 enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 event_key text NOT NULL, UNIQUE(enrollment_id,event_key)
);
CREATE FUNCTION validate_mark() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='assessment_results' THEN
  IF NOT EXISTS (SELECT 1 FROM assessments a JOIN enrollments e ON e.offering_id=a.offering_id
    WHERE e.id=NEW.enrollment_id AND a.id=NEW.assessment_id AND (NEW.score IS NULL OR NEW.score<=a.max_score))
    OR (NEW.released_at IS NOT NULL AND NEW.score IS NULL)
  THEN RAISE EXCEPTION 'Assessment scope or score invalid' USING ERRCODE='23514'; END IF;
 ELSE
  IF NOT EXISTS (SELECT 1 FROM quiz_questions q JOIN assessment_results r ON r.assessment_id=q.assessment_id
    WHERE q.id=NEW.question_id AND r.id=NEW.result_id AND (NEW.awarded IS NULL OR NEW.awarded<=q.points))
  THEN RAISE EXCEPTION 'Question scope or marks invalid' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER result_limits BEFORE INSERT OR UPDATE ON assessment_results FOR EACH ROW EXECUTE FUNCTION validate_mark();
CREATE TRIGGER question_limits BEFORE INSERT OR UPDATE ON quiz_answers FOR EACH ROW EXECUTE FUNCTION validate_mark();
