ALTER TABLE programs ADD COLUMN graduation_rules jsonb;
ALTER TABLE faculty_terms ADD COLUMN closed_at timestamptz(3), ADD COLUMN closed_by uuid REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 ADD CONSTRAINT faculty_closure CHECK ((closed_at IS NULL AND closed_by IS NULL) OR (closed_at IS NOT NULL AND closed_by IS NOT NULL AND archived));
CREATE INDEX faculty_terms_closed_by_idx ON faculty_terms(closed_by);
CREATE TABLE result_revisions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz(3) NOT NULL DEFAULT now(),
 enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 version integer NOT NULL, state text NOT NULL DEFAULT 'SUBMITTED', source text NOT NULL,
 percentage numeric(5,2), band_id uuid NOT NULL REFERENCES grade_bands(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 submitted_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 reason text, reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT, reviewed_at timestamptz(3), decision text,
 published_at timestamptz(3), published_by uuid REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 previous text, snapshot jsonb NOT NULL, UNIQUE(enrollment_id,version),
 CONSTRAINT valid_result CHECK (version>0 AND (percentage IS NULL OR percentage BETWEEN 0 AND 100) AND source IN ('WEIGHTED','MANUAL','SPECIAL')),
 CONSTRAINT result_lifecycle CHECK (
    (source='SPECIAL')=(percentage IS NULL) AND (source='WEIGHTED' AND previous IS NULL OR length(trim(coalesce(reason,'')))>=3)
    AND (reviewed_by IS NULL OR submitted_by<>reviewed_by)
    AND ((state='SUBMITTED' AND reviewed_by IS NULL AND reviewed_at IS NULL)
         OR (state IN ('APPROVED','RETURNED','PUBLISHED') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
    AND ((state='PUBLISHED' AND published_by IS NOT NULL AND published_at IS NOT NULL)
       OR (state<>'PUBLISHED' AND published_by IS NULL AND published_at IS NULL))
    AND (state<>'RETURNED' OR length(trim(coalesce(decision,'')))>=3))
);
CREATE UNIQUE INDEX one_open_result ON result_revisions(enrollment_id) WHERE state IN ('SUBMITTED','APPROVED');
CREATE INDEX result_revisions_band_id_idx ON result_revisions(band_id);
CREATE INDEX result_revisions_submitted_by_idx ON result_revisions(submitted_by);
CREATE INDEX result_revisions_reviewed_by_idx ON result_revisions(reviewed_by);
CREATE INDEX result_revisions_published_by_idx ON result_revisions(published_by);
CREATE FUNCTION guard_result_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (OLD.state IN ('PUBLISHED','RETURNED') OR
  (OLD.state='SUBMITTED' AND NEW.state NOT IN ('APPROVED','RETURNED')) OR
  (OLD.state='APPROVED' AND NEW.state NOT IN ('PUBLISHED','RETURNED')) OR
  (to_jsonb(OLD)-ARRAY['state','decision','reviewed_at','reviewed_by','published_by','published_at']) IS DISTINCT FROM
  (to_jsonb(NEW)-ARRAY['state','decision','reviewed_at','reviewed_by','published_by','published_at'])) THEN
  RAISE EXCEPTION 'Immutable result revision' USING ERRCODE='23514';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM enrollments e JOIN student_terms st ON st.id=e.student_term_id
  JOIN faculty_terms ft ON ft.id=st.faculty_term_id JOIN grade_bands b ON b.faculty_id=ft.faculty_id AND b.version=ft.scale_version
  WHERE e.id=NEW.enrollment_id AND ft.closed_at IS NULL AND b.id=NEW.band_id AND
    ((b.min_pct IS NULL AND NEW.percentage IS NULL AND b.code<>'W') OR (NEW.percentage>=b.min_pct AND NOT EXISTS
     (SELECT 1 FROM grade_bands x WHERE x.faculty_id=b.faculty_id AND x.version=b.version AND x.min_pct>b.min_pct AND x.min_pct<=NEW.percentage)))) THEN
  RAISE EXCEPTION 'Invalid grade or locked term' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER result_guard BEFORE INSERT OR UPDATE ON result_revisions FOR EACH ROW EXECUTE FUNCTION guard_result_revision();
CREATE FUNCTION protect_closed_term() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='faculty_terms' THEN
   IF OLD.closed_at IS NOT NULL THEN RAISE EXCEPTION 'Term locked' USING ERRCODE='23514'; END IF;
 ELSIF EXISTS (SELECT 1 FROM student_terms s JOIN faculty_terms f ON s.faculty_term_id=f.id
  WHERE s.id=CASE WHEN TG_OP='DELETE' THEN OLD.student_term_id ELSE NEW.student_term_id END AND f.closed_at IS NOT NULL) THEN
   RAISE EXCEPTION 'Attempt locked' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_closed_policy BEFORE UPDATE OR DELETE ON faculty_terms FOR EACH ROW EXECUTE FUNCTION protect_closed_term();
CREATE TRIGGER protect_closed_attempt BEFORE INSERT OR UPDATE OR DELETE ON enrollments FOR EACH ROW EXECUTE FUNCTION protect_closed_term();
