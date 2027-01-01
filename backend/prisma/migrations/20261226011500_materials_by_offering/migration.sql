BEGIN;
-- The offering already identifies the course, term and teaching group.
DROP TRIGGER material_target ON course_posts;
DROP FUNCTION check_material_target();
ALTER TABLE course_posts DROP CONSTRAINT material_week;
DROP INDEX course_posts_offering_id_level_id_week_number_idx;
ALTER TABLE course_posts DROP COLUMN level_id;

-- Retain pre-existing posts, including groups that already taught multiple programs.
UPDATE course_posts p
SET week_number = greatest(1, least(1+(t.ends_on-t.starts_on)/7,
  1+((coalesce(p.published_at,p.created_at) AT TIME ZONE 'Africa/Cairo')::date-t.starts_on)/7))
FROM offerings o JOIN faculty_terms ft ON ft.id=o.faculty_term_id JOIN terms t ON t.id=ft.term_id
WHERE p.offering_id=o.id AND p.kind='material' AND p.week_number IS NULL;

ALTER TABLE course_posts ADD CONSTRAINT material_week CHECK (
  (kind='material' AND week_number IS NOT NULL AND week_number>=1)
  OR (kind<>'material' AND week_number IS NULL)
);
CREATE INDEX course_posts_offering_id_week_number_idx ON course_posts(offering_id,week_number);

CREATE FUNCTION check_material_offering() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  weeks integer;
BEGIN
  IF TG_OP='UPDATE' AND (OLD.kind='material' OR NEW.kind='material') AND
    (NEW.kind<>OLD.kind OR NEW.offering_id<>OLD.offering_id OR NEW.author_id<>OLD.author_id) THEN
    RAISE EXCEPTION 'Material group and author cannot be changed' USING ERRCODE='23514';
  END IF;
  IF NEW.kind<>'material' THEN RETURN NEW; END IF;
  SELECT 1+(t.ends_on-t.starts_on)/7 INTO weeks
    FROM offerings o JOIN faculty_terms ft ON ft.id=o.faculty_term_id JOIN terms t ON t.id=ft.term_id
    WHERE o.id=NEW.offering_id AND o.doctor_id=NEW.author_id AND o.state='open'
    FOR SHARE OF o, ft, t;
  IF weeks IS NULL OR NEW.week_number NOT BETWEEN 1 AND weeks THEN
    RAISE EXCEPTION 'Invalid material owner, group or week' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER material_offering BEFORE INSERT OR UPDATE ON course_posts
  FOR EACH ROW EXECUTE FUNCTION check_material_offering();
COMMIT;
