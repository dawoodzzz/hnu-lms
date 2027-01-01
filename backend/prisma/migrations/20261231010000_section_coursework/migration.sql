BEGIN;
-- Existing activities and posts remain visible to the entire teaching group.
ALTER TABLE assessments ADD COLUMN section_id uuid,
  ADD CONSTRAINT assessments_section_id_offering_id_fkey FOREIGN KEY(section_id,offering_id)
    REFERENCES sections(id,offering_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
CREATE INDEX assessments_section_id_offering_id_idx ON assessments(section_id,offering_id);
ALTER TABLE course_posts ADD COLUMN section_id uuid,
  ADD CONSTRAINT course_posts_section_id_offering_id_fkey FOREIGN KEY(section_id,offering_id)
    REFERENCES sections(id,offering_id) ON UPDATE RESTRICT ON DELETE RESTRICT;
CREATE INDEX course_posts_section_id_offering_id_idx ON course_posts(section_id,offering_id);
ALTER TABLE assessments ADD COLUMN created_by uuid REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE result_revisions DROP CONSTRAINT result_lifecycle, ADD CONSTRAINT result_lifecycle CHECK (
    (source='SPECIAL')=(percentage IS NULL) AND (source IN ('WEIGHTED','MANUAL') AND previous IS NULL OR length(trim(coalesce(reason,'')))>=3)
    AND (reviewed_by IS NULL OR submitted_by<>reviewed_by)
    AND ((state='SUBMITTED' AND reviewed_by IS NULL AND reviewed_at IS NULL)
         OR (state IN ('APPROVED','RETURNED','PUBLISHED') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
    AND ((state='PUBLISHED' AND published_by IS NOT NULL AND published_at IS NOT NULL)
       OR (state<>'PUBLISHED' AND published_by IS NULL AND published_at IS NULL))
    AND (state<>'RETURNED' OR length(trim(coalesce(decision,'')))>=3));
DROP INDEX assessments_offering_id_title_key;
CREATE UNIQUE INDEX assessments_offering_id_section_id_title_key ON assessments(offering_id,section_id,title) NULLS NOT DISTINCT;
CREATE OR REPLACE FUNCTION check_material_offering() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  weeks integer;
BEGIN
  IF TG_OP='UPDATE' AND (OLD.kind='material' OR NEW.kind='material') AND
    (NEW.section_id IS DISTINCT FROM OLD.section_id OR NEW.kind<>OLD.kind OR NEW.offering_id<>OLD.offering_id OR NEW.author_id<>OLD.author_id) THEN
    RAISE EXCEPTION 'Material group and author cannot be changed' USING ERRCODE='23514';
  END IF;
  IF NEW.kind<>'material' THEN RETURN NEW; END IF;
  SELECT 1+(t.ends_on-t.starts_on)/7 INTO weeks
    FROM offerings o JOIN faculty_terms ft ON ft.id=o.faculty_term_id JOIN terms t ON t.id=ft.term_id
    WHERE o.id=NEW.offering_id AND o.state='open' AND NOT ft.archived AND NOT t.archived
      AND (o.doctor_id=NEW.author_id OR EXISTS (
        SELECT 1 FROM section_tas ta JOIN users u ON u.id=ta.ta_id
        WHERE ta.section_id=NEW.section_id AND ta.ta_id=NEW.author_id AND u.role='ta' AND u.state='active'
      ))
    FOR SHARE OF o, ft, t;
  IF weeks IS NULL OR NEW.week_number NOT BETWEEN 1 AND weeks THEN
    RAISE EXCEPTION 'Invalid material owner, group or week' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
COMMIT;
