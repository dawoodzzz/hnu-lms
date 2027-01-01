# HNU LMS & SIS — Database design with authentication

**39 tables · 83 foreign keys**. The original drawing covers the 24 academic and user tables. Each user can now have zero or more revocable sessions.

One enrollment connects a student’s term to a course offering. It starts as a registration request, can enter a queue or advisor review, and holds the published result once complete. A later retake creates a separate enrollment.

The design supports multiple HNU faculties. Each faculty has one level of programs and can label them departments. The interface is in English. [Cairo University’s FCAI SIS](https://github.com/fcai-sis) remains the main reference, especially its [course prerequisites](https://github.com/fcai-sis/shared-models/blob/56fcf02a54f37581c744e34aab09b0e200db7f45/src/models/coursePrerequisite.model.ts), [semester courses](https://github.com/fcai-sis/shared-models/blob/56fcf02a54f37581c744e34aab09b0e200db7f45/src/models/semesterCourse.model.ts) and [enrollments](https://github.com/fcai-sis/shared-models/blob/56fcf02a54f37581c744e34aab09b0e200db7f45/src/models/enrollment.model.ts). The simplified rules below are proposed for HNU.

![HNU entity relationships](HNU-Core-ERD.png)

[Scalable ERD](HNU-Core-ERD.svg) · [Complete Mermaid source](HNU-Core-ERD.mmd)

# What changed

| Area | How the smaller design works |
| --- | --- |
| Identity | Staff fields live on users. Students have a separate academic profile. Each account has one role. Advising is a doctor assignment for a term. |
| Academic structure | One plan per program. The academic year lives on terms. One faculty_terms row supplies the registration windows, credit limits and grading version. |
| Registration | A single enrollment changes state. Waitlist order comes from a timestamp and ID. Review decisions, section changes and corrections are recorded in audit_events. |
| Assessment | Assessments handle assignments, quizzes, exams and projects. Assessment results combine one submission with its mark. Enrollments retain the final result. |
| Learning | Course posts support resources, announcements and simple discussions. Attendance uses a recurring meeting and a date. |
| Later features | Private messaging, a notification inbox, reusable question banks, multiple submissions per task, room inventory, complex schedule exceptions and dedicated project-team or training workflows are deferred. |

# Data dictionary

Every table has **id** (generated UUID primary key) and **created_at** (timestamp with time zone, set on insert). Each arrow is a UUID foreign key to the target’s id. A question mark means nullable. U means unique. All other fields are required. Index foreign keys unless another index already starts with that column. Protect referenced academic IDs from changes and deletion.

Dates use the university’s local calendar. Times use Africa/Cairo for scheduling. The type ts is a timestamp with time zone. Use nonnegative numeric(6,2) for cr, numeric(9,3) for marks, numeric(5,2) from 0 to 100 for pct, and numeric(3,2) from 0 to 4 for gp. Codes retain leading zeroes.

## People and faculties

| Table | Columns and constraints |
| --- | --- |
| **academic_imports** | program_id → programs, actor_id? → users, kind text, cohort int, version text, digest text, source text, snapshot jsonb<br>Immutable reviewed package per program, cohort, kind and version. |
| **prior_attempts** | import_id → academic_imports, student_id → students, course_id → courses, band_id → grade_bands, start_year int, season text, source_page int, source_code text, credits numeric, percentage? numeric, published_at ts<br>Published transfer results with their original term and mapped course. |
| **security_windows** | bucket text U, hits int, expires_at ts<br>Shared, pseudonymous rate counters. |
| **material_versions** | post_id → course_posts, revision int, file_key text U, file_name text, file_type text, file_size int<br>Superseded private attachments, retained for 30 days. |
| **auth_sessions** | user_id → users, mfa_verified bool, refresh_digest char(64) U, expires_at ts, revoked_at? ts<br><br>One session per login. Only a digest is retained. Positive lifetime. Revoke on logout, password changes and account disable. |
| **faculties** | code char(2) U, name text U, unit_label text, active bool<br><br>Two digits 01–99. Unit label is Program or Department. Keep issued codes stable. |
| **programs** | faculty_id → faculties, code char(2), name text, graduation_credits cr, elective_credits cr, active bool, graduation_rules? json<br><br>U(faculty_id,code), U(faculty_id,name). Code 01–99. Elective target ≤ graduation target. Freeze the original code and faculty after use. |
| **users** | email text U, password_hash? text, mfa_secret? text, mfa_step? bigint, mfa_recovery text[], mfa_pending? text, mfa_challenge? text, mfa_until? ts, verified_at? ts, role text, state text, faculty_id? → faculties, program_id? → programs, employee_no? text U, name_en text, name_ar text, personal_email? text, phone? text, photo_key? text, title? text, office? text, office_hours? text, employment_state? text, token_digest? text, token_purpose? text, token_expires_at? ts<br><br>Normalize university email. Roles are super_admin, faculty_admin, doctor, ta or student. Require a faculty and a unique employee number for staff roles. A staff program, if given, belongs to this faculty. Super Admin has no faculty. Students derive scope from their current program. Active users require verified email and password hash. Token purpose, digest and expiry must appear together for a single active claim or reset. Invalidate on use. |
| **students** | user_id → users U, student_no char(16) U, admission_year smallint, admission_program_id → programs, current_program_id → programs, serial int, birth_date? date, gender? text, status text<br><br>U(admission_program_id,admission_year,serial). Serial 1–99999. User role must be student. Keep admission details fixed on transfer. Status is active, deferred, suspended, transferred, withdrawn or graduated. |

## Terms and progression

| Table | Columns and constraints |
| --- | --- |
| **terms** | start_year smallint, season text, starts_on date, ends_on date, archived bool<br><br>U(start_year,season). The year is the start of the academic year. Start precedes end. |
| **faculty_terms** | faculty_id → faculties, term_id → terms, register_from ts, register_until ts, add_drop_from ts, add_drop_until ts, late_until? ts, withdraw_until ts, low_cutoff gp, high_cutoff gp, low_limit cr, standard_limit cr, high_limit cr, entrant_limit? cr, allow_improvement bool, scale_version int, extension_until? ts, archived bool, closed_at? ts, closed_by? → users<br><br>U(faculty_id,term_id). Valid ordered windows. Late deadline follows normal close if present. Low cutoff < high cutoff. Limits are nondecreasing. Positive scale version. Lock rules at registration opening. Summer uses its own row. Start year and season come from terms. |
| **levels** | program_id → programs, number smallint, label text, min_credits cr<br><br>U(program_id,number), U(program_id,min_credits). Thresholds increase from zero. Engineering uses levels 0–4. |
| **student_terms** | student_id → students, faculty_term_id → faculty_terms, term_id → terms, level_id → levels, advisor_id? → users, group_code? text, section_code? text, override_reason? text, standing text<br><br>U(student_id,term_id). Match the faculty term and the level’s program at entry. The level preserves the historical program. An advisor must be an assigned doctor in this faculty. Supply group and section together. Standing is good or probation. Log level and group overrides. Home group and section stay fixed for a term unless an admin records a change. |

## Curriculum and teaching

| Table | Columns and constraints |
| --- | --- |
| **courses** | code text U, title_en text, title_ar? text, credits cr, lecture_hours cr, tutorial_hours cr, lab_hours cr, workshop_hours cr, archived bool<br><br>Uppercase code. Freeze credits after an offering has been published. Allow a zero-credit training requirement. |
| **program_courses** | program_id → programs, course_id → courses, category text, mandatory bool, level_id? → levels, season? text, active bool<br><br>U(program_id,course_id). If set, level belongs to program. Categories are university, general, faculty, specialization, project and training. Index course_id. Mandatory courses count once. |
| **prerequisites** | course_id → courses, required_course_id → courses<br><br>U(course_id,required_course_id). Reject self-links and every cycle. All prerequisite pairs must be satisfied. Index required_course_id. |
| **offerings** | course_id → courses, faculty_term_id → faculty_terms, doctor_id → users, code text, capacity int, state text, waitlist_enabled bool, grading_state text, grading_revision int<br><br>U(course_id,faculty_term_id,code). Positive capacity. Doctor belongs to the hosting faculty. Draft, open, closed or cancelled. Several offerings can share the course and term. |

## Sections and registration

| Table | Columns and constraints |
| --- | --- |
| **sections** | offering_id → offerings, program_id? → programs, group_code text, section_code text, capacity int<br><br>Unique group and section per program within the offering, treating null program as one shared scope. Positive seats ≤ offering capacity. No section rows means lecture only. |
| **section_tas** | section_id → sections, ta_id → users<br><br>U(section_id,ta_id). TA role required. Index ta_id. A TA can work in multiple sections. |
| **meetings** | offering_id → offerings, section_id? → sections, kind text, room text, weekday smallint, starts_at time, ends_at time<br><br>ISO weekday 1–7. Start before end. Section must match offering. Empty section means the full offering. Check overlapping times for room, teacher, TA and student. Use a campus-wide room code. |
| **registration_changes** | enrollment_id → enrollments, request_key uuid, kind text, reason text, status text, reviewed_by? → users, reviewed_at? ts, decision_note? text<br>One pending drop or withdrawal per enrollment. Preserve every decision. |
| **registration_notices** | enrollment_id → enrollments, event_key text, outcome text, reason? text, read_at? ts, attempts int, next_at ts, sent_at? ts<br>One durable notice per decision. Delivery is retried independently. |
| **enrollments** | request_key? uuid, student_term_id → student_terms, offering_id → offerings, course_id → courses, section_id? → sections, status text, requested_at ts, queued_at? ts, registered_at? ts, exception_reason? text, reviewed_by? → users, reviewed_at? ts, decision_note? text, credits cr, percentage? pct, band_id? → grade_bands, published_at? ts, published_by? → users<br><br>Partial U(student_term_id,course_id) except rejected, dropped or cancelled rows. Course matches offering. Terms must agree. Section belongs to offering. Index offering_id, status, queued_at and id for the waitlist. Snapshot credits. An applied correction keeps the same row and logs the old result. |

## Grades and coursework

| Table | Columns and constraints |
| --- | --- |
| **grade_bands** | faculty_id → faculties, version int, code text, min_pct? pct, points gp, gpa_mode text, passes? bool<br><br>U(faculty_id,version,code). U(faculty_id,version,min_pct) for numeric bands. One numeric band starts at 0 per scale. Special codes have no threshold. GPA mode is count, exclude or pending. Freeze published versions. Use pending for special outcomes until explicitly configured. |
| **assessments** | section_id? → sections, created_by? → users, offering_id → offerings, kind text, title text, instructions? text, attachment_key? text, weight pct, max_score marks, opens_at? ts, due_at? ts, closes_at? ts, time_limit_min? int, published_at? ts<br><br>Unique title per group and section. Null section means the entire group. TAs create activities in their assigned sections. New activities use raw points and store zero in the legacy weight field. Publish marks separately. Only the doctor proposes the final mark out of 100 for faculty approval. |
| **assessment_results** | enrollment_id → enrollments, assessment_id → assessments, started_at? ts, submitted_at? ts, response? text, file_key? text, score? marks, feedback? text, graded_by? → users, released_at? ts, deadline_at? ts, revision int<br><br>U(enrollment_id,assessment_id). Same offering required. One submission or quiz attempt per task. Accept manual marks for in-person exams. A score cannot exceed the maximum. Missing and zero differ. Index assessment_id. |
| **quiz_questions** | assessment_id → assessments, position smallint, prompt text, kind text, answer_key? text, points marks, choices text[]<br><br>U(assessment_id,position). Quiz only. Positive order and points. Written, short answer, multiple choice or true/false. Sum of points equals quiz maximum. Hide the key from students. |

## Responses, attendance and communication

| Table | Columns and constraints |
| --- | --- |
| **submission_revisions** | result_id → assessment_results, request_key uuid, version int, response? text, file_key? text, file_name? text, file_type? text, file_size? int<br>One immutable receipt per accepted submission. |
| **teaching_reads** | enrollment_id → enrollments, event_key text<br>One acknowledgement per activity, reminder or released score. |
| **result_revisions** | enrollment_id → enrollments, version int, state text, source text, percentage? pct, band_id → grade_bands, submitted_by → users, reason? text, reviewed_by? → users, reviewed_at? ts, decision? text, published_at? ts, published_by? → users, previous? text, snapshot json<br>One pending review per attempt. Published and returned revisions are immutable. |
| **quiz_answers** | result_id → assessment_results, question_id → quiz_questions, response text, awarded? marks<br><br>U(result_id,question_id). Question and result belong to one quiz. Award ≤ question points. Freeze the response on submission. Total awarded supplies the result score. |
| **attendance_sessions** | meeting_id → meetings, held_on date, mode text, staff_id → users, revision int, opened_at? ts, late_at? ts, closes_at? ts, closed_at? ts<br>Unique per meeting and date. Manual, smart or excluded from attendance. |
| **attendance_checks** | session_id → attendance_sessions, enrollment_id → enrollments, decision text, checked_at ts<br>One current verification decision per enrollment and session. No coordinates, QR payload or device identifier. |
| **ai_grading_guides** | assessment_id → assessments, author_id → users, version int, instructions text, questions jsonb, maximum marks, file_key? text, file_name? text, file_size? int<br>Private versioned rubric. One optional scanned reference PDF. |
| **ai_grading_runs** | guide_id → ai_grading_guides, doctor_id → users, request_key uuid, model text, scope text<br>Immutable selection of one, selected or all eligible submissions. Unique request per doctor. |
| **ai_grading_items** | run_id → ai_grading_runs, result_id → assessment_results, submission_id → submission_revisions, result_revision int, breakdown jsonb, suggested? marks, reviewed? marks, decision text, revision int, published_at? ts, attempts int, available_at ts, lease_id? uuid, lease_until? ts, failure? text<br>One active job per result. Each suggestion belongs to an exact submission. Doctors and assigned TAs can publish a numeric activity mark after explicit review. |
| **attendance** | meeting_id → meetings, enrollment_id → enrollments, held_on date, mark text, marked_by → users<br><br>U(meeting_id,held_on,enrollment_id). Check term, weekday, offering and section at class time. Present, absent, late or excused. Index enrollment_id and held_on. |
| **course_posts** | section_id? → sections, offering_id → offerings, author_id → users, parent_id? → course_posts, kind text, title? text, body? text, file_key? text, url? text, published_at? ts, week_number? int, file_name? text, file_type? text, file_size? int, revision int, edited_at? ts, locked bool, hidden bool<br><br>Materials belong to exactly one course offering in a term. Group posts are shared. For a section post, only enrolled or completed members of that section can read it as students. TAs publish only to their assigned sections. The author can edit their material while the group is open. The audience stays fixed. Each resource may include text, a private file and an HTTP(S) link. Index offering_id and week_number. |
| **audit_events** | actor_id? → users, action text, entity_type text, entity_id uuid, old_value? text, new_value? text, reason? text<br><br>Append only. One event per changed business value or state transition. Null actor means system. Target is a historical identifier. No credentials or full record dumps. Index entity_type, entity_id and created_at. |

# Registration rules

**Admission and transfers.** Create accepted accounts manually or by import. Preapproved students claim a number with a matching university email, verify a one-use code and set a password. Store only a digest with purpose and expiry. Rate-limit verification. The one current token replaces older tokens. The server owns role assignment. Login uses university email and password.

**Numbering.** An example is 2026-01-03-00042. Lock the original program during allocation, select the next serial for its admission year and issue it in the same transaction. Retain all issued numbers. Do not allow deletion that would permit reuse. A repeat import must resolve to the existing student. Stop at 99999. Transfers change only the current program. Earlier student terms keep their historical level and program.

**Faculty boundaries.** Super Admin manages the university. Faculty Admin manages only the current faculty. Doctors manage their offerings and assigned advisees. TAs can act only within assigned sections. Students access their own data. A cross-faculty offering grants roster access for teaching only. A program can share an offering when its plan contains the course and a matching or shared section exists where required.

**Credit rules.** Use the greatest level threshold reached by distinct passed credits. Log any admin override. Initial regular-term limits are 12 credits below 2.00, 18 from 2.00 to below 3.00, and 21 from 3.00 to 4.00. Configure first-term and summer limits explicitly. Use the home faculty’s settings. Missing GPA is distinct from zero.

| Enrollment state | Meaning and transition |
| --- | --- |
| pending_review | All student submissions start here. Only home faculty administrators or super administrators can decide. Record reviewer, time, reason and decision. Approval reruns eligibility checks. Rejection ends this request. |
| waitlisted | No seat, credits or grades. The home administrator reviews students in queued_at and id order after rechecking rules. An ineligible request receives an explanation. |
| enrolled | A seat is confirmed. Assign a compatible section if required. Roster, attendance and assessment access begin here. |
| dropped, cancelled or rejected | No seat or transcript entry. Retain the row. A fresh request is possible within the permitted window. |
| withdrawn | Release the seat, retain W and keep the attempt visible. |
| completed | A published result exists. A failing grade remains a completed attempt. A later term can contain a new attempt. |

**Course registration.** Administrators can add an eligible student directly or approve a pending request. Both paths serialize seat allocation with academic changes. Validate the registration window, eligible program, published passing prerequisites, repeat rules, term load, timetable and capacity. Use the usual group and section. For a repeat, choose a compatible free section without changing other classes. Resolve ties by most free seats, then section ID. Pending requests reserve no seats. A rejected attempt is retained when a student reapplies.

**Consistency.** Enforce same-parent foreign keys for faculty term and term, offering and course, and section and offering. Use unique target pairs of id and scope for those composite checks. Check same-term and same-offering rules across tables in the registration or grading transaction. An audit entry must accompany every status change, approved exception, group transfer, grade correction and override. Store each old and new value separately, never as a serialized table.

# Assessment and GPA

Each activity stores an earned score and its maximum. A missing score differs from zero. Saved grades become visible only after explicit publication. Attendance counts present and late entries separately from absences and excuses. Skipped classes are excluded. The doctor submits a final mark out of 100 independently of attendance and coursework. The faculty reviews and publishes that mark before it counts towards GPA. Corrections and special outcomes need a reason.

| Band | Minimum % | Points |
| --- | ---: | ---: |
| A+ | 97 | 4.00 |
| A | 93 | 4.00 |
| A- | 89 | 3.70 |
| B+ | 84 | 3.30 |
| B | 80 | 3.00 |
| B- | 76 | 2.70 |
| C+ | 73 | 2.30 |
| C | 70 | 2.00 |
| C- | 67 | 1.70 |
| D+ | 64 | 1.30 |
| D | 60 | 1.00 |
| F | 0 | 0.00 |

One term’s grade uses the attempt from that term. CGPA uses the highest eligible published points per course, weighted by the recorded credits. Count passed credits once. A zero denominator gives an unavailable average. A grade correction updates the same enrollment and retains old values in the audit history. A retake never overwrites an earlier enrollment.

Numeric results require a matching band and percentage. Special results IC, W, DE, CO and Abs have a null percentage. An unconfigured W is excluded from the registration GPA. Other special codes stay pending until confirmed. For three credits improved from D to B+ plus a two-credit A, the cumulative result is (3 × 3.30 + 2 × 4.00) ÷ 5 = **3.58**.

# Review before implementation

The proposed scope allows one current submission with revision history or one quiz attempt per assessment, one attachment per post or submission and one active study plan per program. A retake of a whole course remains separate. Group codes are stored on student terms. The actual assigned section is saved with each enrollment.

Confirm the real faculty and program codes, level thresholds, entrant and summer limits, repeat eligibility after a pass, and special-grade treatment before using real student records. These are configurable project decisions. The design does not establish official university regulations.
