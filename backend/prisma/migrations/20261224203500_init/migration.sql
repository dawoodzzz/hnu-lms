BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "unit_label" AS ENUM ('Program', 'Department');

-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('super_admin', 'faculty_admin', 'doctor', 'ta', 'student');

-- CreateEnum
CREATE TYPE "account_state" AS ENUM ('invited', 'active', 'disabled');

-- CreateEnum
CREATE TYPE "token_purpose" AS ENUM ('activation', 'password_reset');

-- CreateEnum
CREATE TYPE "student_status" AS ENUM ('active', 'deferred', 'suspended', 'transferred', 'withdrawn', 'graduated');

-- CreateEnum
CREATE TYPE "season" AS ENUM ('fall', 'spring', 'summer');

-- CreateEnum
CREATE TYPE "academic_standing" AS ENUM ('good', 'probation');

-- CreateEnum
CREATE TYPE "course_category" AS ENUM ('university', 'general', 'faculty', 'specialization', 'project', 'training');

-- CreateEnum
CREATE TYPE "offering_state" AS ENUM ('draft', 'open', 'closed', 'cancelled');

-- CreateEnum
CREATE TYPE "meeting_kind" AS ENUM ('lecture', 'tutorial', 'lab', 'workshop', 'exam');

-- CreateEnum
CREATE TYPE "enrollment_status" AS ENUM ('pending_review', 'waitlisted', 'enrolled', 'dropped', 'cancelled', 'rejected', 'withdrawn', 'completed');

-- CreateEnum
CREATE TYPE "gpa_mode" AS ENUM ('count', 'exclude', 'pending');

-- CreateEnum
CREATE TYPE "assessment_kind" AS ENUM ('assignment', 'quiz', 'exam', 'project', 'practical', 'attendance', 'other');

-- CreateEnum
CREATE TYPE "question_kind" AS ENUM ('written', 'short_answer', 'true_false');

-- CreateEnum
CREATE TYPE "attendance_mark" AS ENUM ('present', 'absent', 'late', 'excused');

-- CreateEnum
CREATE TYPE "post_kind" AS ENUM ('material', 'announcement', 'discussion', 'reply');

-- CreateTable
CREATE TABLE "faculties" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "code" CHAR(2) NOT NULL,
    "name" TEXT NOT NULL,
    "unit_label" "unit_label" NOT NULL DEFAULT 'Program',
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "faculties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "programs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "faculty_id" UUID NOT NULL,
    "code" CHAR(2) NOT NULL,
    "name" TEXT NOT NULL,
    "graduation_credits" DECIMAL(6,2) NOT NULL,
    "elective_credits" DECIMAL(6,2) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "email" TEXT NOT NULL,
    "password_hash" TEXT,
    "verified_at" TIMESTAMPTZ(3),
    "role" "user_role" NOT NULL,
    "state" "account_state" NOT NULL DEFAULT 'invited',
    "faculty_id" UUID,
    "program_id" UUID,
    "employee_no" TEXT,
    "name_en" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "personal_email" TEXT,
    "phone" TEXT,
    "photo_key" TEXT,
    "title" TEXT,
    "office" TEXT,
    "office_hours" TEXT,
    "employment_state" TEXT,
    "token_digest" TEXT,
    "token_purpose" "token_purpose",
    "token_expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "students" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" UUID NOT NULL,
    "student_no" CHAR(16) NOT NULL,
    "admission_year" SMALLINT NOT NULL,
    "admission_program_id" UUID NOT NULL,
    "current_program_id" UUID NOT NULL,
    "serial" INTEGER NOT NULL,
    "birth_date" DATE,
    "gender" TEXT,
    "status" "student_status" NOT NULL DEFAULT 'active',

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "start_year" SMALLINT NOT NULL,
    "season" "season" NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,

    CONSTRAINT "terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faculty_terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "faculty_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "register_from" TIMESTAMPTZ(3) NOT NULL,
    "register_until" TIMESTAMPTZ(3) NOT NULL,
    "add_drop_from" TIMESTAMPTZ(3) NOT NULL,
    "add_drop_until" TIMESTAMPTZ(3) NOT NULL,
    "late_until" TIMESTAMPTZ(3),
    "withdraw_until" TIMESTAMPTZ(3) NOT NULL,
    "low_cutoff" DECIMAL(3,2) NOT NULL,
    "high_cutoff" DECIMAL(3,2) NOT NULL,
    "low_limit" DECIMAL(6,2) NOT NULL,
    "standard_limit" DECIMAL(6,2) NOT NULL,
    "high_limit" DECIMAL(6,2) NOT NULL,
    "entrant_limit" DECIMAL(6,2),
    "allow_improvement" BOOLEAN NOT NULL,
    "scale_version" INTEGER NOT NULL,

    CONSTRAINT "faculty_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "levels" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "program_id" UUID NOT NULL,
    "number" SMALLINT NOT NULL,
    "label" TEXT NOT NULL,
    "min_credits" DECIMAL(6,2) NOT NULL,

    CONSTRAINT "levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "student_id" UUID NOT NULL,
    "faculty_term_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "level_id" UUID NOT NULL,
    "advisor_id" UUID,
    "group_code" TEXT,
    "section_code" TEXT,
    "override_reason" TEXT,
    "standing" "academic_standing" NOT NULL DEFAULT 'good',

    CONSTRAINT "student_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "code" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "title_ar" TEXT,
    "credits" DECIMAL(6,2) NOT NULL,
    "lecture_hours" DECIMAL(6,2) NOT NULL,
    "tutorial_hours" DECIMAL(6,2) NOT NULL,
    "lab_hours" DECIMAL(6,2) NOT NULL,
    "workshop_hours" DECIMAL(6,2) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program_courses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "program_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "category" "course_category" NOT NULL,
    "mandatory" BOOLEAN NOT NULL,
    "level_id" UUID,
    "season" "season",

    CONSTRAINT "program_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prerequisites" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "course_id" UUID NOT NULL,
    "required_course_id" UUID NOT NULL,

    CONSTRAINT "prerequisites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offerings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "course_id" UUID NOT NULL,
    "faculty_term_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "state" "offering_state" NOT NULL DEFAULT 'draft',

    CONSTRAINT "offerings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "offering_id" UUID NOT NULL,
    "program_id" UUID,
    "group_code" TEXT NOT NULL,
    "section_code" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,

    CONSTRAINT "sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "section_tas" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "section_id" UUID NOT NULL,
    "ta_id" UUID NOT NULL,

    CONSTRAINT "section_tas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meetings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "offering_id" UUID NOT NULL,
    "section_id" UUID,
    "kind" "meeting_kind" NOT NULL,
    "room" TEXT NOT NULL,
    "weekday" SMALLINT NOT NULL,
    "starts_at" TIME(0) NOT NULL,
    "ends_at" TIME(0) NOT NULL,

    CONSTRAINT "meetings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "student_term_id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "section_id" UUID,
    "status" "enrollment_status" NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "queued_at" TIMESTAMPTZ(3),
    "registered_at" TIMESTAMPTZ(3),
    "exception_reason" TEXT,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "decision_note" TEXT,
    "credits" DECIMAL(6,2) NOT NULL,
    "percentage" DECIMAL(5,2),
    "band_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "published_by" UUID,

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grade_bands" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "faculty_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "min_pct" DECIMAL(5,2),
    "points" DECIMAL(3,2) NOT NULL,
    "gpa_mode" "gpa_mode" NOT NULL DEFAULT 'pending',
    "passes" BOOLEAN,

    CONSTRAINT "grade_bands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "offering_id" UUID NOT NULL,
    "kind" "assessment_kind" NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "attachment_key" TEXT,
    "weight" DECIMAL(5,2) NOT NULL,
    "max_score" DECIMAL(9,3) NOT NULL,
    "opens_at" TIMESTAMPTZ(3),
    "due_at" TIMESTAMPTZ(3),
    "closes_at" TIMESTAMPTZ(3),
    "time_limit_min" INTEGER,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_results" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enrollment_id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3),
    "submitted_at" TIMESTAMPTZ(3),
    "response" TEXT,
    "file_key" TEXT,
    "score" DECIMAL(9,3),
    "feedback" TEXT,
    "graded_by" UUID,
    "released_at" TIMESTAMPTZ(3),

    CONSTRAINT "assessment_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_questions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assessment_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "prompt" TEXT NOT NULL,
    "kind" "question_kind" NOT NULL,
    "answer_key" TEXT,
    "points" DECIMAL(9,3) NOT NULL,

    CONSTRAINT "quiz_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_answers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "result_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "response" TEXT NOT NULL,
    "awarded" DECIMAL(9,3),

    CONSTRAINT "quiz_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "meeting_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "held_on" DATE NOT NULL,
    "mark" "attendance_mark" NOT NULL,
    "marked_by" UUID NOT NULL,

    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_posts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "offering_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "parent_id" UUID,
    "kind" "post_kind" NOT NULL,
    "title" TEXT,
    "body" TEXT,
    "file_key" TEXT,
    "url" TEXT,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "course_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "old_value" TEXT,
    "new_value" TEXT,
    "reason" TEXT,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "faculties_code_key" ON "faculties"("code");

-- CreateIndex
CREATE UNIQUE INDEX "faculties_name_key" ON "faculties"("name");

-- CreateIndex
CREATE UNIQUE INDEX "programs_faculty_id_code_key" ON "programs"("faculty_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "programs_faculty_id_name_key" ON "programs"("faculty_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "programs_id_faculty_id_key" ON "programs"("id", "faculty_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_employee_no_key" ON "users"("employee_no");

-- CreateIndex
CREATE INDEX "users_faculty_id_idx" ON "users"("faculty_id");

-- CreateIndex
CREATE INDEX "users_program_id_faculty_id_idx" ON "users"("program_id", "faculty_id");

-- CreateIndex
CREATE UNIQUE INDEX "students_user_id_key" ON "students"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "students_student_no_key" ON "students"("student_no");

-- CreateIndex
CREATE INDEX "students_current_program_id_idx" ON "students"("current_program_id");

-- CreateIndex
CREATE UNIQUE INDEX "students_admission_program_id_admission_year_serial_key" ON "students"("admission_program_id", "admission_year", "serial");

-- CreateIndex
CREATE UNIQUE INDEX "terms_start_year_season_key" ON "terms"("start_year", "season");

-- CreateIndex
CREATE INDEX "faculty_terms_term_id_idx" ON "faculty_terms"("term_id");

-- CreateIndex
CREATE UNIQUE INDEX "faculty_terms_faculty_id_term_id_key" ON "faculty_terms"("faculty_id", "term_id");

-- CreateIndex
CREATE UNIQUE INDEX "faculty_terms_id_term_id_key" ON "faculty_terms"("id", "term_id");

-- CreateIndex
CREATE UNIQUE INDEX "levels_program_id_number_key" ON "levels"("program_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "levels_program_id_min_credits_key" ON "levels"("program_id", "min_credits");

-- CreateIndex
CREATE UNIQUE INDEX "levels_id_program_id_key" ON "levels"("id", "program_id");

-- CreateIndex
CREATE INDEX "student_terms_faculty_term_id_term_id_idx" ON "student_terms"("faculty_term_id", "term_id");

-- CreateIndex
CREATE INDEX "student_terms_term_id_idx" ON "student_terms"("term_id");

-- CreateIndex
CREATE INDEX "student_terms_level_id_idx" ON "student_terms"("level_id");

-- CreateIndex
CREATE INDEX "student_terms_advisor_id_idx" ON "student_terms"("advisor_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_terms_student_id_term_id_key" ON "student_terms"("student_id", "term_id");

-- CreateIndex
CREATE UNIQUE INDEX "courses_code_key" ON "courses"("code");

-- CreateIndex
CREATE INDEX "program_courses_course_id_idx" ON "program_courses"("course_id");

-- CreateIndex
CREATE INDEX "program_courses_level_id_program_id_idx" ON "program_courses"("level_id", "program_id");

-- CreateIndex
CREATE UNIQUE INDEX "program_courses_program_id_course_id_key" ON "program_courses"("program_id", "course_id");

-- CreateIndex
CREATE INDEX "prerequisites_required_course_id_idx" ON "prerequisites"("required_course_id");

-- CreateIndex
CREATE UNIQUE INDEX "prerequisites_course_id_required_course_id_key" ON "prerequisites"("course_id", "required_course_id");

-- CreateIndex
CREATE INDEX "offerings_faculty_term_id_state_idx" ON "offerings"("faculty_term_id", "state");

-- CreateIndex
CREATE INDEX "offerings_doctor_id_idx" ON "offerings"("doctor_id");

-- CreateIndex
CREATE UNIQUE INDEX "offerings_course_id_faculty_term_id_code_key" ON "offerings"("course_id", "faculty_term_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "offerings_id_course_id_key" ON "offerings"("id", "course_id");

-- CreateIndex
CREATE INDEX "sections_program_id_idx" ON "sections"("program_id");

-- CreateIndex
CREATE UNIQUE INDEX "sections_offering_id_program_id_group_code_section_code_key" ON "sections"("offering_id", "program_id", "group_code", "section_code");

-- CreateIndex
CREATE UNIQUE INDEX "sections_shared_code_key" ON "sections"("offering_id", "group_code", "section_code") WHERE (program_id IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "sections_id_offering_id_key" ON "sections"("id", "offering_id");

-- CreateIndex
CREATE INDEX "section_tas_ta_id_idx" ON "section_tas"("ta_id");

-- CreateIndex
CREATE UNIQUE INDEX "section_tas_section_id_ta_id_key" ON "section_tas"("section_id", "ta_id");

-- CreateIndex
CREATE INDEX "meetings_offering_id_idx" ON "meetings"("offering_id");

-- CreateIndex
CREATE INDEX "meetings_section_id_offering_id_idx" ON "meetings"("section_id", "offering_id");

-- CreateIndex
CREATE INDEX "meetings_room_weekday_starts_at_idx" ON "meetings"("room", "weekday", "starts_at");

-- CreateIndex
CREATE INDEX "enrollments_student_term_id_idx" ON "enrollments"("student_term_id");

-- CreateIndex
CREATE INDEX "enrollments_offering_id_course_id_idx" ON "enrollments"("offering_id", "course_id");

-- CreateIndex
CREATE INDEX "enrollments_course_id_idx" ON "enrollments"("course_id");

-- CreateIndex
CREATE INDEX "enrollments_section_id_offering_id_idx" ON "enrollments"("section_id", "offering_id");

-- CreateIndex
CREATE INDEX "enrollments_reviewed_by_idx" ON "enrollments"("reviewed_by");

-- CreateIndex
CREATE INDEX "enrollments_band_id_idx" ON "enrollments"("band_id");

-- CreateIndex
CREATE INDEX "enrollments_published_by_idx" ON "enrollments"("published_by");

-- CreateIndex
CREATE INDEX "enrollments_offering_id_status_queued_at_id_idx" ON "enrollments"("offering_id", "status", "queued_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_one_counted_attempt" ON "enrollments"("student_term_id", "course_id") WHERE (status NOT IN ('rejected', 'dropped', 'cancelled'));

-- CreateIndex
CREATE UNIQUE INDEX "grade_bands_faculty_id_version_code_key" ON "grade_bands"("faculty_id", "version", "code");

-- CreateIndex
CREATE UNIQUE INDEX "grade_bands_faculty_id_version_min_pct_key" ON "grade_bands"("faculty_id", "version", "min_pct");

-- CreateIndex
CREATE UNIQUE INDEX "assessments_offering_id_title_key" ON "assessments"("offering_id", "title");

-- CreateIndex
CREATE INDEX "assessment_results_assessment_id_idx" ON "assessment_results"("assessment_id");

-- CreateIndex
CREATE INDEX "assessment_results_graded_by_idx" ON "assessment_results"("graded_by");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_results_enrollment_id_assessment_id_key" ON "assessment_results"("enrollment_id", "assessment_id");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_questions_assessment_id_position_key" ON "quiz_questions"("assessment_id", "position");

-- CreateIndex
CREATE INDEX "quiz_answers_question_id_idx" ON "quiz_answers"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_answers_result_id_question_id_key" ON "quiz_answers"("result_id", "question_id");

-- CreateIndex
CREATE INDEX "attendance_enrollment_id_held_on_idx" ON "attendance"("enrollment_id", "held_on");

-- CreateIndex
CREATE INDEX "attendance_marked_by_idx" ON "attendance"("marked_by");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_meeting_id_held_on_enrollment_id_key" ON "attendance"("meeting_id", "held_on", "enrollment_id");

-- CreateIndex
CREATE INDEX "course_posts_offering_id_published_at_idx" ON "course_posts"("offering_id", "published_at");

-- CreateIndex
CREATE INDEX "course_posts_author_id_idx" ON "course_posts"("author_id");

-- CreateIndex
CREATE INDEX "course_posts_parent_id_offering_id_idx" ON "course_posts"("parent_id", "offering_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_posts_id_offering_id_key" ON "course_posts"("id", "offering_id");

-- CreateIndex
CREATE INDEX "audit_events_actor_id_idx" ON "audit_events"("actor_id");

-- CreateIndex
CREATE INDEX "audit_events_entity_type_entity_id_created_at_idx" ON "audit_events"("entity_type", "entity_id", "created_at");

-- AddForeignKey
ALTER TABLE "programs" ADD CONSTRAINT "programs_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "faculties"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "faculties"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_program_id_faculty_id_fkey" FOREIGN KEY ("program_id", "faculty_id") REFERENCES "programs"("id", "faculty_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_admission_program_id_fkey" FOREIGN KEY ("admission_program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_current_program_id_fkey" FOREIGN KEY ("current_program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "faculty_terms" ADD CONSTRAINT "faculty_terms_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "faculties"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "faculty_terms" ADD CONSTRAINT "faculty_terms_term_id_fkey" FOREIGN KEY ("term_id") REFERENCES "terms"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "levels" ADD CONSTRAINT "levels_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "student_terms" ADD CONSTRAINT "student_terms_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "student_terms" ADD CONSTRAINT "student_terms_faculty_term_id_term_id_fkey" FOREIGN KEY ("faculty_term_id", "term_id") REFERENCES "faculty_terms"("id", "term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "student_terms" ADD CONSTRAINT "student_terms_term_id_fkey" FOREIGN KEY ("term_id") REFERENCES "terms"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "student_terms" ADD CONSTRAINT "student_terms_level_id_fkey" FOREIGN KEY ("level_id") REFERENCES "levels"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "student_terms" ADD CONSTRAINT "student_terms_advisor_id_fkey" FOREIGN KEY ("advisor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "program_courses" ADD CONSTRAINT "program_courses_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "program_courses" ADD CONSTRAINT "program_courses_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "program_courses" ADD CONSTRAINT "program_courses_level_id_program_id_fkey" FOREIGN KEY ("level_id", "program_id") REFERENCES "levels"("id", "program_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "prerequisites" ADD CONSTRAINT "prerequisites_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "prerequisites" ADD CONSTRAINT "prerequisites_required_course_id_fkey" FOREIGN KEY ("required_course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "offerings" ADD CONSTRAINT "offerings_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "offerings" ADD CONSTRAINT "offerings_faculty_term_id_fkey" FOREIGN KEY ("faculty_term_id") REFERENCES "faculty_terms"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "offerings" ADD CONSTRAINT "offerings_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sections" ADD CONSTRAINT "sections_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "offerings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sections" ADD CONSTRAINT "sections_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "section_tas" ADD CONSTRAINT "section_tas_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "section_tas" ADD CONSTRAINT "section_tas_ta_id_fkey" FOREIGN KEY ("ta_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "offerings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_section_id_offering_id_fkey" FOREIGN KEY ("section_id", "offering_id") REFERENCES "sections"("id", "offering_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_student_term_id_fkey" FOREIGN KEY ("student_term_id") REFERENCES "student_terms"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_offering_id_course_id_fkey" FOREIGN KEY ("offering_id", "course_id") REFERENCES "offerings"("id", "course_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_section_id_offering_id_fkey" FOREIGN KEY ("section_id", "offering_id") REFERENCES "sections"("id", "offering_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_band_id_fkey" FOREIGN KEY ("band_id") REFERENCES "grade_bands"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "grade_bands" ADD CONSTRAINT "grade_bands_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "faculties"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "offerings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assessment_results" ADD CONSTRAINT "assessment_results_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assessment_results" ADD CONSTRAINT "assessment_results_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessments"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assessment_results" ADD CONSTRAINT "assessment_results_graded_by_fkey" FOREIGN KEY ("graded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessments"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "assessment_results"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "quiz_questions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "meetings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_marked_by_fkey" FOREIGN KEY ("marked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "course_posts" ADD CONSTRAINT "course_posts_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "offerings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "course_posts" ADD CONSTRAINT "course_posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "course_posts" ADD CONSTRAINT "course_posts_parent_id_offering_id_fkey" FOREIGN KEY ("parent_id", "offering_id") REFERENCES "course_posts"("id", "offering_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- PostgreSQL row checks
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

COMMIT;
