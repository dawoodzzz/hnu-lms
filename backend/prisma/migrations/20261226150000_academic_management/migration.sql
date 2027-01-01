BEGIN;
-- Preserve the catalog, transcript references and timetable when retiring a term or course.
ALTER TABLE terms ADD COLUMN archived BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE faculty_terms ADD COLUMN archived BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE courses ADD COLUMN archived BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE program_courses ADD COLUMN active BOOLEAN NOT NULL DEFAULT true;
COMMIT;
