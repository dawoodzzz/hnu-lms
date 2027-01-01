import assert from "node:assert/strict";
import { Prisma } from "../src/generated/prisma/client.ts";
import { localDatabase } from "./local-db.mjs";

const db = localDatabase();
try {
  const [schema] = await db.$queryRaw`
    SELECT current_database() AS database, current_user AS username,
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
      count(*) FILTER (WHERE contype='p')::int AS primary_keys,
      count(*) FILTER (WHERE contype='f')::int AS foreign_keys,
      count(*) FILTER (WHERE contype='c')::int AS checks,
      count(*) FILTER (WHERE NOT convalidated)::int AS unvalidated
    FROM pg_constraint
    WHERE connamespace='public'::regnamespace AND conrelid <> '_prisma_migrations'::regclass`;
  console.table([schema]);
  assert.equal(schema.database, "hnu_dev");
  assert.equal(schema.username, "hnu");
  assert.equal(schema.superuser, false);
  assert.equal(schema.primary_keys, 39);
  assert.equal(schema.foreign_keys, 83);
  assert.equal(schema.checks, 74);
  assert.equal(schema.unvalidated, 0);
  const triggers = await db.$queryRaw`
    SELECT tgname::text AS name FROM pg_trigger
    WHERE tgrelid IN ('public.enrollments'::regclass, 'public.student_terms'::regclass,
                      'public.offerings'::regclass, 'public.faculty_terms'::regclass, 'public.course_posts'::regclass)
      AND NOT tgisinternal AND tgenabled IN ('O', 'A')`;
  for (const name of ["enrollment_eligibility", "student_term_identity", "offering_term_identity", "faculty_term_identity", "material_offering"]) {
    assert.ok(triggers.some(t => t.name === name), "Missing database guard: " + name);
  }

  const counts = {};
  for (const name of Object.values(Prisma.ModelName)) {
    if (["AiGradingGuide", "AiGradingRun", "AiGradingItem"].includes(name)) continue;
    if (["AuthSession","MaterialVersion","SecurityWindow","AcademicImport","PriorAttempt","RegistrationChange","RegistrationNotice","TeachingRead","ResultRevision","SubmissionRevision","AttendanceCheck"].includes(name)) continue; // operational records are never seeded
    const delegate = name[0].toLowerCase() + name.slice(1);
    counts[name] = await db[delegate].count();
    assert.ok(counts[name] > 0, "Missing demo rows in " + name);
  }
  assert.equal(Object.keys(counts).length, 25);
  console.table(counts);
  console.log("Total application rows:", Object.values(counts).reduce((a,b) => a + b, 0));

  const attempts = await db.enrollment.findMany({
    where: {
      studentTerm: { student: { studentNo: "2025-01-03-00001" } },
      course: { code: "CSE101" }, status: "COMPLETED",
    },
    orderBy: { publishedAt: "asc" },
    select: { percentage: true, band: { select: { code: true } } },
  });
  assert.deepEqual(attempts.map(a => [Number(a.percentage), a.band.code]), [[52, "F"], [86, "B+"]]);
  const statuses = await db.enrollment.groupBy({ by: ["status"], _count: true });
  console.table(statuses);
  for (const state of ["ENROLLED", "WAITLISTED", "PENDING_REVIEW", "COMPLETED"]) {
    assert.ok(statuses.some(r => r.status === state), "Missing registration case: " + state);
  }
  const inconsistencies = await db.$queryRaw`
    SELECT 'overcapacity' AS problem FROM offerings o JOIN enrollments e ON e.offering_id=o.id
      WHERE e.status='enrolled' GROUP BY o.id HAVING count(*) > o.capacity
    UNION ALL
    SELECT 'invalid activity mark' FROM assessment_results r JOIN assessments a ON a.id=r.assessment_id
      JOIN enrollments e ON e.id=r.enrollment_id
      WHERE r.score>a.max_score OR r.score<0 OR (r.released_at IS NOT NULL AND r.score IS NULL)
      OR a.offering_id<>e.offering_id OR (a.section_id IS NOT NULL AND a.section_id IS DISTINCT FROM e.section_id)
    UNION ALL
    SELECT 'quiz points' FROM assessment_results r JOIN quiz_answers a ON r.id=a.result_id
      GROUP BY r.id HAVING sum(a.awarded) <> r.score
    UNION ALL
    SELECT 'wrong term' FROM enrollments e JOIN student_terms s ON e.student_term_id=s.id
      JOIN offerings o ON o.id=e.offering_id JOIN faculty_terms ft ON ft.id=o.faculty_term_id
      WHERE ft.term_id <> s.term_id
    UNION ALL
    SELECT 'missing register' FROM attendance a LEFT JOIN attendance_sessions s
      ON s.meeting_id=a.meeting_id AND s.held_on=a.held_on WHERE s.id IS NULL
    UNION ALL
    SELECT 'wrong section' FROM attendance a JOIN meetings m ON m.id=a.meeting_id
      JOIN enrollments e ON e.id=a.enrollment_id
      WHERE e.offering_id <> m.offering_id OR (m.section_id IS NOT NULL AND m.section_id IS DISTINCT FROM e.section_id)
      OR extract(isodow FROM a.held_on) <> m.weekday`;
  assert.deepEqual(inconsistencies, []);
  console.log("Verified local schema, enrollment guards, retakes, assessment and attendance examples.");
} finally {
  await db.$disconnect();
}
