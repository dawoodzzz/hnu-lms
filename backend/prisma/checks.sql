-- PostgreSQL row checks missing from the Prisma schema language.
-- Already included in 20261224203500_init. Do not run twice.
-- Prisma db push alone will not install these constraints.

ALTER TABLE faculties
  ADD CONSTRAINT faculty_code_format CHECK (code ~ '^[0-9]{2}$' AND code <> '00');

ALTER TABLE programs
  ADD CONSTRAINT program_code_format CHECK (code ~ '^[0-9]{2}$' AND code <> '00'),
  ADD CONSTRAINT program_credit_targets CHECK (elective_credits BETWEEN 0 AND graduation_credits);

ALTER TABLE users
  ADD CONSTRAINT user_email_normalized CHECK (email = lower(btrim(email)) AND email <> ''),
  ADD CONSTRAINT user_active_credentials CHECK (
    state <> 'active' OR (verified_at IS NOT NULL AND nullif(password_hash, '') IS NOT NULL)
  ),
  ADD CONSTRAINT user_staff_scope CHECK (
    (role IN ('faculty_admin', 'doctor', 'ta') AND faculty_id IS NOT NULL
      AND nullif(btrim(employee_no), '') IS NOT NULL)
    OR (role IN ('super_admin', 'student') AND faculty_id IS NULL
      AND program_id IS NULL AND employee_no IS NULL)
  ),
  ADD CONSTRAINT user_token_complete CHECK (
    num_nonnulls(token_digest, token_purpose, token_expires_at) IN (0, 3)
  );

ALTER TABLE students
  ADD CONSTRAINT student_serial_range CHECK (serial BETWEEN 1 AND 99999),
  ADD CONSTRAINT student_number_format CHECK (
    student_no ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{5}$'
    AND left(student_no, 4) = admission_year::text
    AND right(student_no, 5) = lpad(serial::text, 5, '0')
  );

ALTER TABLE terms
  ADD CONSTRAINT term_dates CHECK (starts_on < ends_on);

ALTER TABLE faculty_terms
  ADD CONSTRAINT faculty_term_windows CHECK (
    register_from < register_until AND add_drop_from < add_drop_until
    AND (late_until IS NULL OR register_until < late_until)
    AND withdraw_until >= add_drop_until AND withdraw_until >= register_until
  ),
  ADD CONSTRAINT faculty_term_cutoffs CHECK (0 <= low_cutoff AND low_cutoff < high_cutoff AND high_cutoff <= 4),
  ADD CONSTRAINT faculty_term_loads CHECK (
    0 <= low_limit AND low_limit <= standard_limit AND standard_limit <= high_limit
    AND (entrant_limit IS NULL OR entrant_limit >= 0)
  ),
  ADD CONSTRAINT faculty_term_scale CHECK (scale_version > 0);

ALTER TABLE levels
  ADD CONSTRAINT level_threshold CHECK (number >= 0 AND min_credits >= 0);

ALTER TABLE student_terms
  ADD CONSTRAINT home_section_pair CHECK ((group_code IS NULL) = (section_code IS NULL));

ALTER TABLE courses
  ADD CONSTRAINT course_code_uppercase CHECK (code <> '' AND code = upper(code)),
  ADD CONSTRAINT course_nonnegative_hours CHECK (
    least(credits, lecture_hours, tutorial_hours, lab_hours, workshop_hours) >= 0
  );

ALTER TABLE prerequisites
  ADD CONSTRAINT prerequisite_not_self CHECK (course_id <> required_course_id);

ALTER TABLE offerings ADD CONSTRAINT offering_seats CHECK (capacity > 0);
ALTER TABLE sections ADD CONSTRAINT section_seats CHECK (capacity > 0);

ALTER TABLE meetings
  ADD CONSTRAINT meeting_weekday CHECK (weekday BETWEEN 1 AND 7),
  ADD CONSTRAINT meeting_times CHECK (starts_at < ends_at);

ALTER TABLE enrollments
  ADD CONSTRAINT enrollment_credits CHECK (credits >= 0),
  ADD CONSTRAINT enrollment_pct CHECK (percentage BETWEEN 0 AND 100),
  ADD CONSTRAINT enrollment_waitlist CHECK (status <> 'waitlisted' OR queued_at IS NOT NULL),
  ADD CONSTRAINT enrollment_review CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL)),
  ADD CONSTRAINT enrollment_result CHECK (
    (status IN ('completed', 'withdrawn') AND band_id IS NOT NULL
      AND published_at IS NOT NULL AND published_by IS NOT NULL)
    OR (status NOT IN ('completed', 'withdrawn')
      AND num_nonnulls(band_id, percentage, published_at, published_by) = 0)
  ),
  ADD CONSTRAINT withdrawal_no_percentage CHECK (status <> 'withdrawn' OR percentage IS NULL);

ALTER TABLE grade_bands
  ADD CONSTRAINT grade_version CHECK (version > 0),
  ADD CONSTRAINT grade_threshold CHECK (min_pct BETWEEN 0 AND 100),
  ADD CONSTRAINT grade_points CHECK (points BETWEEN 0 AND 4);

ALTER TABLE assessments
  ADD CONSTRAINT assessment_weight CHECK (weight BETWEEN 0 AND 100),
  ADD CONSTRAINT assessment_maximum CHECK (max_score > 0),
  ADD CONSTRAINT assessment_duration CHECK (time_limit_min > 0),
  ADD CONSTRAINT assessment_dates CHECK (
    opens_at <= due_at AND due_at <= closes_at AND opens_at <= closes_at
  );

ALTER TABLE assessment_results
  ADD CONSTRAINT assessment_score CHECK (score >= 0),
  ADD CONSTRAINT submission_order CHECK (started_at <= submitted_at);

ALTER TABLE quiz_questions
  ADD CONSTRAINT question_position_points CHECK (position > 0 AND points > 0);

ALTER TABLE quiz_answers ADD CONSTRAINT answer_mark CHECK (awarded >= 0);

ALTER TABLE course_posts
  ADD CONSTRAINT post_parent CHECK ((kind = 'reply') = (parent_id IS NOT NULL) AND parent_id <> id),
  ADD CONSTRAINT post_content CHECK (
    coalesce(nullif(btrim(body), ''), nullif(btrim(file_key), ''), nullif(btrim(url), '')) IS NOT NULL
  );
