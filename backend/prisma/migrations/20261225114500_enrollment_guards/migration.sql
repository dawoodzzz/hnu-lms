BEGIN;

-- Validate the actual term ID. The teaching faculty can differ from the student's.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM enrollments e
    JOIN student_terms st ON st.id = e.student_term_id
    JOIN offerings o ON o.id = e.offering_id
    JOIN faculty_terms ft ON ft.id = o.faculty_term_id
    WHERE st.term_id <> ft.term_id
  ) THEN
    RAISE EXCEPTION 'Existing enrollment terms disagree. Resolve the affected records first.';
  END IF;
END $$;

CREATE FUNCTION check_enrollment_eligibility() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  owner_id uuid;
  term_start date;
  cutoff timestamptz;
BEGIN
  SELECT st.student_id, t.starts_on INTO owner_id, term_start
    FROM student_terms st
    JOIN terms t ON t.id = st.term_id
    JOIN offerings o ON o.id = NEW.offering_id
    JOIN faculty_terms ft ON ft.id = o.faculty_term_id AND ft.term_id = st.term_id
    WHERE st.id = NEW.student_term_id
    FOR SHARE OF st, o, ft;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Enrollment and offering must share a term'
      USING ERRCODE = '23514', CONSTRAINT = 'enrollment_term_match';
  END IF;

  IF NEW.status NOT IN ('enrolled', 'completed', 'withdrawn') THEN
    RETURN NEW;
  END IF;
  -- Publishing a grade must not apply a newly changed curriculum retroactively.
  IF TG_OP = 'UPDATE' AND OLD.status IN ('enrolled', 'completed', 'withdrawn')
     AND (NEW.student_term_id, NEW.offering_id, NEW.course_id, NEW.registered_at)
       IS NOT DISTINCT FROM (OLD.student_term_id, OLD.offering_id, OLD.course_id, OLD.registered_at)
  THEN
    RETURN NEW;
  END IF;

  cutoff := LEAST(COALESCE(NEW.registered_at, NEW.requested_at), statement_timestamp());
  IF EXISTS (
    SELECT 1 FROM prerequisites p
    WHERE p.course_id = NEW.course_id AND NOT EXISTS (
      SELECT 1 FROM student_terms prior
      JOIN terms t ON t.id = prior.term_id
      JOIN enrollments previous ON previous.student_term_id = prior.id
      JOIN grade_bands b ON b.id = previous.band_id
      WHERE prior.student_id = owner_id AND t.starts_on < term_start
        AND previous.course_id = p.required_course_id
        AND previous.status = 'completed' AND b.passes IS TRUE
        AND previous.published_at <= cutoff
    )
  ) THEN
    RAISE EXCEPTION 'Missing a published passing prerequisite'
      USING ERRCODE = '23514', CONSTRAINT = 'enrollment_prerequisites';
  END IF;
  RETURN NEW;
END $$;

-- AFTER sees all rows in a single historical import, including prior attempts.
CREATE TRIGGER enrollment_eligibility
AFTER INSERT OR UPDATE OF student_term_id, offering_id, course_id, status, registered_at, requested_at
ON enrollments FOR EACH ROW EXECUTE FUNCTION check_enrollment_eligibility();

-- Keep the term and student identities stable once these records have dependents.
CREATE FUNCTION protect_registration_parent() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF (TG_TABLE_NAME = 'student_terms' AND EXISTS (SELECT 1 FROM enrollments WHERE student_term_id = OLD.id))
  OR (TG_TABLE_NAME = 'offerings' AND EXISTS (SELECT 1 FROM enrollments WHERE offering_id = OLD.id))
  OR (TG_TABLE_NAME = 'faculty_terms' AND EXISTS (SELECT 1 FROM offerings WHERE faculty_term_id = OLD.id))
  THEN
    RAISE EXCEPTION 'Cannot reassign a referenced academic record'
      USING ERRCODE = '23514', CONSTRAINT = 'registration_parent_in_use';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER student_term_identity BEFORE UPDATE OF student_id, term_id ON student_terms
FOR EACH ROW WHEN (OLD.student_id <> NEW.student_id OR OLD.term_id <> NEW.term_id)
EXECUTE FUNCTION protect_registration_parent();
CREATE TRIGGER offering_term_identity BEFORE UPDATE OF faculty_term_id ON offerings
FOR EACH ROW WHEN (OLD.faculty_term_id <> NEW.faculty_term_id)
EXECUTE FUNCTION protect_registration_parent();
CREATE TRIGGER faculty_term_identity BEFORE UPDATE OF term_id ON faculty_terms
FOR EACH ROW WHEN (OLD.term_id <> NEW.term_id)
EXECUTE FUNCTION protect_registration_parent();

COMMIT;
