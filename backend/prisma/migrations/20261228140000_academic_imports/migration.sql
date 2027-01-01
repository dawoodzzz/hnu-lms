CREATE TABLE academic_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 program_id uuid NOT NULL REFERENCES programs(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
 actor_id uuid REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
 kind text NOT NULL CHECK (kind IN ('CURRICULUM','HISTORY')),
 cohort smallint NOT NULL CHECK (cohort BETWEEN 1900 AND 2200),
 version text NOT NULL,
 digest char(64) NOT NULL,
 source text NOT NULL,
 snapshot jsonb NOT NULL,
 UNIQUE(program_id,cohort,kind,version)
);
CREATE INDEX academic_imports_actor_id_idx ON academic_imports(actor_id);
CREATE TABLE prior_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 import_id uuid NOT NULL REFERENCES academic_imports(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
 student_id uuid NOT NULL REFERENCES students(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
 course_id uuid NOT NULL REFERENCES courses(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
 band_id uuid NOT NULL REFERENCES grade_bands(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
 start_year smallint NOT NULL,
 season season NOT NULL,
 source_page integer NOT NULL,
 source_code text NOT NULL,
 credits decimal(6,2) NOT NULL CHECK (credits >= 0),
 percentage decimal(5,2) CHECK (percentage BETWEEN 0 AND 100),
 published_at timestamptz(3) NOT NULL,
 UNIQUE(student_id,start_year,season,course_id)
);
CREATE INDEX prior_attempts_import_id_idx ON prior_attempts(import_id);
CREATE INDEX prior_attempts_course_id_idx ON prior_attempts(course_id);
CREATE INDEX prior_attempts_band_id_idx ON prior_attempts(band_id);
