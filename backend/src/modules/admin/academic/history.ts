import type { Transaction } from "../../../db.ts";
import type { Prisma } from "../../../generated/prisma/client.ts";
import { forbidden, notFound } from "../../../http.ts";
import { Report, termKey, sum, type History } from "./packageFormat.ts";

export async function inspectHistory(tx: Transaction, p: History, scope: string | undefined, r: Report) {
  const faculty = await tx.faculty.findUnique({ where: { code: p.facultyCode, active: true } });
  if (scope && faculty?.id !== scope) throw forbidden();
  if (!faculty) throw notFound();
  const program = await tx.program.findFirstOrThrow({
    where: { facultyId: faculty.id, code: p.programCode, active: true },
  });
  const target = await tx.facultyTerm.findFirst({
    where: { facultyId: faculty.id, term: { ...p.target, archived: false }, archived: false },
    include: { term: true },
  });
  if (!target) r.reject("Target", "Set up the target term and its faculty policy first.");
  const students = await tx.student.findMany({
    where: {
      studentNo: { in: p.students.map((s) => s.studentNo) },
      currentProgramId: program.id,
      admissionYear: p.cohort,
      status: "ACTIVE",
      user: { state: { not: "DISABLED" } },
    },
    include: {
      priorAttempts: true,
      terms: {
        select: {
          termId: true,
          term: { select: { season: true, startYear: true } },
          enrollments: {
            where: { status: { notIn: ["CANCELLED", "REJECTED", "DROPPED"] } },
            select: { courseId: true },
          },
        },
      },
    },
  });
  const found = new Map(students.map((s) => [s.studentNo, s]));
  const courses = await tx.course.findMany({
    where: { programCourses: { some: { programId: program.id, active: true } }, archived: false },
    select: { id: true, code: true, credits: true },
  });
  const catalog = new Map(courses.map((c) => [c.code, c]));
  const bands = await tx.gradeBand.findMany({
    where: { facultyId: faculty.id },
    orderBy: { minPct: "desc" },
  });
  const inserts: Omit<Prisma.PriorAttemptCreateManyInput, "importId">[] = [];
  const unique = new Set<string>();
  for (const s of p.students) {
    if (unique.has(s.studentNo)) r.reject(s.studentNo, "Duplicate student record.");
    unique.add(s.studentNo);
    const student = found.get(s.studentNo);
    if (!student) {
      r.reject(s.studentNo, "Student is outside this program or cohort, or is inactive.");
      continue;
    }
    if (!student.terms.some((t) => t.termId === target?.termId))
      r.reject(s.studentNo, "Assign the student to the target term first.");
    if (s.expectedAttempts !== s.attempts.length)
      r.reject(s.studentNo, "The source attempt count does not match.");
    const seen = new Set<string>(),
      earned = new Map<string, number>();
    for (const a of s.attempts) {
      const key = [s.studentNo, a.startYear, a.season, a.courseCode].join(" · ");
      const reject = (reason: string) => r.reject(key, reason, a.sourcePage);
      const course = catalog.get(a.courseCode);
      const scale = bands.filter((b) => b.version === a.scaleVersion);
      const grade = scale.find((b) => b.code === a.grade);
      if (!course || !grade) {
        reject("Unknown equivalent course or grade in this scale version.");
        continue;
      }
      const attemptKey = termKey(a) + "/" + course.id;
      if (seen.has(attemptKey)) {
        reject("Duplicate attempt in one term.");
        continue;
      }
      seen.add(attemptKey);
      if (
        termKey(a) >= termKey(p.target) ||
        Date.parse(a.publishedAt) > Date.now() ||
        new Date(a.publishedAt).getUTCFullYear() < a.startYear
      )
        reject("Only published attempts before the target term are eligible.");
      if (Number(course.credits) !== a.credits)
        reject("Credits do not match the approved course equivalent.");
      const band = scale.find(
        (b) => b.minPct !== null && a.percentage !== null && Number(b.minPct) <= a.percentage,
      );
      if (grade.code === "W" ? a.percentage !== null : grade.minPct === null || band?.id !== grade.id)
        reject("Percentage and grade disagree, or the result is unresolved.");
      if (grade.passes) earned.set(course.id, a.credits);
      if (
        student.terms.some(
          (t) => termKey(t.term) === termKey(a) && t.enrollments.some((e) => e.courseId === course.id),
        )
      )
        reject("An enrollment already exists for the same term and course.");
      const old = student.priorAttempts.find((o) => o.courseId === course.id && termKey(o) === termKey(a));
      const changed =
        old &&
        (old.sourceCode !== a.sourceCode ||
          old.bandId !== grade.id ||
          Number(old.credits) !== a.credits ||
          (old.percentage === null ? null : Number(old.percentage)) !== a.percentage ||
          old.publishedAt.getTime() !== Date.parse(a.publishedAt));
      r.compare(
        "Attempt",
        key,
        a.sourcePage,
        old,
        changed ? ["published result"] : [],
        a.sourceCode + " → " + a.courseCode + " · " + a.grade + " · Scale " + a.scaleVersion,
      );
      if (!old)
        inserts.push({
          studentId: student.id,
          courseId: course.id,
          bandId: grade.id,
          startYear: a.startYear,
          season: a.season,
          sourceCode: a.sourceCode,
          sourcePage: a.sourcePage,
          credits: a.credits,
          percentage: a.percentage,
          publishedAt: new Date(a.publishedAt),
        });
    }
    if (
      student.priorAttempts.some(
        (row) => termKey(row) < termKey(p.target) && !seen.has(termKey(row) + "/" + row.courseId),
      )
    )
      r.reject(s.studentNo, "The file omits an earlier imported attempt.");
    if (sum([...earned.values()]) !== s.earnedCredits)
      r.reject(
        s.studentNo,
        "Earned credits do not match the source after excluding repeats and withdrawals.",
      );
  }
  return {
    programId: program.id,
    totals: {
      students: p.students.length,
      attempts: p.students.reduce((n, s) => n + s.attempts.length, 0),
      newAttempts: inserts.length,
    },
    apply: async () => program.id,
    async save(importId: string) {
      if (inserts.length)
        await tx.priorAttempt.createMany({ data: inserts.map((a) => ({ ...a, importId })) });
    },
  };
}
