import pg from "pg";
const db = new pg.Client({connectionString: process.env.DATABASE_URL});
await db.connect();
try {
  await db.query(`DO $$
    BEGIN
      IF NOT (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid())
        OR to_regclass('public.ai_grading_guides') IS NULL OR to_regclass('public.ai_grading_runs') IS NULL OR to_regclass('public.ai_grading_items') IS NULL
        OR to_regclass('public.assessments_section_id_offering_id_idx') IS NULL
        OR to_regclass('public.ai_item_active_result') IS NULL
        OR to_regclass('public.attendance_sessions') IS NULL OR to_regclass('public.attendance_checks') IS NULL
        OR to_regclass('public.result_revisions') IS NULL
        OR to_regclass('public.submission_revisions') IS NULL OR to_regclass('public.teaching_reads') IS NULL
        OR to_regclass('public.registration_changes') IS NULL
        OR to_regclass('public.registration_notices') IS NULL
        OR to_regclass('public.academic_imports') IS NULL
        OR to_regclass('public.prior_attempts') IS NULL
        OR to_regclass('public.material_versions') IS NULL
        OR to_regclass('public.security_windows') IS NULL
        OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.users'::regclass AND tgname='invalidate_security_context' AND tgenabled='O')
        OR NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid='public.enrollments_one_counted_attempt'::regclass AND indisvalid AND indpred IS NOT NULL)
        OR (SELECT count(*) FROM pg_trigger WHERE tgname IN ('enrollment_eligibility','material_offering','student_term_identity','offering_term_identity','faculty_term_identity') AND tgenabled='O') <> 5
        OR EXISTS (SELECT 1 FROM pg_constraint WHERE connamespace='public'::regnamespace AND NOT convalidated)
        OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.enrollments'::regclass AND conname='enrollment_review')
      THEN RAISE EXCEPTION 'Schema or transport verification failed'; END IF;
    END $$;
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM hnu_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hnu_app;
    REVOKE ALL ON public._prisma_migrations FROM hnu_app;
    REVOKE UPDATE, DELETE ON public.academic_imports, public.prior_attempts FROM hnu_app;
    REVOKE UPDATE, DELETE ON public.submission_revisions FROM hnu_app;
    REVOKE UPDATE, DELETE ON public.ai_grading_guides, public.ai_grading_runs FROM hnu_app;
    REVOKE DELETE ON public.ai_grading_items FROM hnu_app;
    REVOKE DELETE ON public.result_revisions FROM hnu_app;
    REVOKE DELETE ON public.registration_changes, public.registration_notices FROM hnu_app;
    REVOKE UPDATE, DELETE ON public.audit_events FROM hnu_app;
    DO $$
    BEGIN
      IF has_schema_privilege('hnu_app', 'public', 'CREATE')
         OR has_table_privilege('hnu_app','public._prisma_migrations','UPDATE')
         OR has_table_privilege('hnu_app','public.audit_events','DELETE')
         OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname='hnu_app' AND (rolsuper OR rolcreatedb OR rolcreaterole))
      THEN RAISE EXCEPTION 'Excessive application privileges'; END IF;
    END $$;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hnu_app;`);
  console.log("TLS, enrollment and material guards, runtime grants verified.");
} finally { await db.end(); }
