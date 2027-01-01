BEGIN;

ALTER TABLE course_posts
  ADD COLUMN level_id uuid REFERENCES levels(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD COLUMN week_number smallint,
  ADD COLUMN file_name text,
  ADD COLUMN file_type text,
  ADD COLUMN file_size integer,
  ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN edited_at timestamptz(3),
  ADD CONSTRAINT post_revision CHECK (revision > 0),
  ADD CONSTRAINT material_week CHECK (
    (level_id IS NULL AND week_number IS NULL) OR
    (kind = 'material' AND level_id IS NOT NULL AND week_number IS NOT NULL AND week_number > 0)
  ),
  ADD CONSTRAINT material_file CHECK (
    (file_name IS NULL AND file_type IS NULL AND file_size IS NULL) OR
    (kind = 'material' AND file_key IS NOT NULL AND file_name IS NOT NULL AND file_type IS NOT NULL
     AND file_size IS NOT NULL AND file_size BETWEEN 1 AND 536870912)
  );

CREATE INDEX course_posts_offering_id_level_id_week_number_idx
  ON course_posts(offering_id, level_id, week_number);

-- Migrate an existing resource only when its audience is unambiguous.
-- Other legacy material remains available to its owner for explicit assignment.
WITH audience AS (
  SELECT e.offering_id, min(st.level_id::text)::uuid AS target
  FROM enrollments e JOIN student_terms st ON st.id = e.student_term_id
  WHERE e.status IN ('enrolled','completed')
  GROUP BY e.offering_id HAVING count(DISTINCT st.level_id) = 1
)
UPDATE course_posts p
SET level_id = a.target,
    week_number = greatest(1, least(1 + (t.ends_on - t.starts_on) / 7,
      1 + ((coalesce(p.published_at,p.created_at) AT TIME ZONE 'Africa/Cairo')::date - t.starts_on) / 7))
FROM audience a JOIN offerings o ON a.offering_id = o.id
JOIN faculty_terms ft ON ft.id = o.faculty_term_id JOIN terms t ON t.id = ft.term_id
WHERE p.offering_id = a.offering_id AND p.kind = 'material';

CREATE FUNCTION check_material_target() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  weeks integer;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.kind = 'material' AND (
    OLD.kind <> NEW.kind OR OLD.offering_id <> NEW.offering_id OR OLD.author_id <> NEW.author_id
    OR (OLD.level_id IS NOT NULL AND OLD.level_id IS DISTINCT FROM NEW.level_id)
  ) THEN
    RAISE EXCEPTION 'A published material cannot change audience or author' USING ERRCODE = '23514';
  END IF;
  IF NEW.kind <> 'material' THEN RETURN NEW; END IF;

  SELECT 1 + (t.ends_on - t.starts_on) / 7 INTO weeks
  FROM offerings o JOIN faculty_terms ft ON ft.id = o.faculty_term_id
  JOIN terms t ON t.id = ft.term_id
  WHERE o.id = NEW.offering_id AND o.doctor_id = NEW.author_id AND o.state = 'open'
  FOR SHARE OF o, ft, t;
  IF weeks IS NULL OR NEW.week_number IS NULL OR NEW.week_number NOT BETWEEN 1 AND weeks
     OR NEW.level_id IS NULL THEN
    RAISE EXCEPTION 'Invalid material owner, week or level' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM enrollments e JOIN student_terms st ON st.id=e.student_term_id
    WHERE e.offering_id=NEW.offering_id AND e.status IN ('enrolled','completed') AND st.level_id=NEW.level_id
  ) AND NOT EXISTS (
    SELECT 1 FROM offerings o JOIN faculty_terms ft ON ft.id=o.faculty_term_id
    JOIN program_courses pc ON pc.course_id=o.course_id JOIN programs pr ON pr.id=pc.program_id
    WHERE o.id=NEW.offering_id AND pc.level_id=NEW.level_id AND pr.faculty_id=ft.faculty_id
      AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.offering_id=o.id AND e.status IN ('enrolled','completed'))
  ) AND (TG_OP='INSERT' OR OLD.level_id IS NULL) THEN
    RAISE EXCEPTION 'Level does not belong to this course offering' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER material_target BEFORE INSERT OR UPDATE ON course_posts
  FOR EACH ROW EXECUTE FUNCTION check_material_target();

COMMIT;
