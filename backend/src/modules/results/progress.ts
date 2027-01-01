import { z } from "zod";
import type { Transaction } from "../../db.ts";
import {
  Prisma,
  type EnrollmentStatus,
} from "../../generated/prisma/client.ts";
import { facultyScope, type Principal } from "../auth/access.ts";
import { requireRule as check } from "../teaching/common.ts";
import { summarize } from "../registration/policy.ts";
import {
  termKey,
  sum,
  type Curriculum,
} from "../admin/academic/packageFormat.ts";
import { uuid, forbidden } from "../../http.ts";

export const categories = [
  "UNIVERSITY",
  "GENERAL",
  "FACULTY",
  "SPECIALIZATION",
  "PROJECT",
  "TRAINING",
] as const;
const rules = z.strictObject({
  minGpa: z.number().min(0).max(4).multipleOf(0.01),
  electives: z.record(
    z.enum(categories),
    z.number().min(0).max(9999).multipleOf(0.01),
  ),
});
const baseline = {
  minGpa: 0,
  electives: {
    UNIVERSITY: 0,
    GENERAL: 0,
    FACULTY: 0,
    SPECIALIZATION: 0,
    PROJECT: 0,
    TRAINING: 0,
  },
};
export async function saveRules(
  tx: Transaction,
  actor: Principal,
  body: unknown,
) {
  const v = z
    .strictObject({
      id: uuid,
      rules,
      reason: z.string().trim().min(3).max(600),
    })
    .parse(body);
  const p = await tx.program.findFirstOrThrow({
    where: { id: v.id, facultyId: facultyScope(actor) },
    include: {
      curriculum: {
        where: { active: true, mandatory: false },
        include: { course: true },
      },
    },
  });
  check(
    sum(Object.values(v.rules.electives)) === +p.electiveCredits,
    "The category quotas must add up to the program elective target.",
  );
  for (const c of categories)
    check(
      v.rules.electives[c] <=
        sum(
          p.curriculum
            .filter((a) => a.category === c)
            .map((a) => +a.course.credits),
        ),
      "Not enough elective credits in " +
        c +
        ". Complete the curriculum first.",
    );
  await tx.program.update({
    where: { id: p.id },
    data: { graduationRules: v.rules },
  });
  await tx.auditEvent.create({
    data: {
      entityType: "program",
      entityId: p.id,
      actorId: actor.id,
      action: "graduation_rules",
      oldValue: JSON.stringify(p.graduationRules),
      newValue: JSON.stringify(v.rules),
      reason: v.reason,
    },
  });
  return { id: p.id };
}
export function planRules(value: Prisma.JsonValue) {
  const parsed = rules.safeParse(value);
  return parsed.success ? parsed.data : baseline;
}
export async function transcript(
  tx: Transaction,
  actor: Principal,
  studentId: string,
  termId?: string,
) {
  const self = actor.role === "STUDENT",
    advisor = actor.role === "DOCTOR";
  if ((self && actor.student?.id !== studentId) || (advisor && !termId))
    throw forbidden();
  const where: Prisma.StudentWhereInput = { id: studentId };
  if (advisor)
    where.terms = {
      some: {
        advisorId: actor.id,
        termId,
        facultyTerm: { archived: false, term: { archived: false } },
      },
    };
  if (actor.role === "FACULTY_ADMIN")
    where.currentProgram = { facultyId: facultyScope(actor) };
  const now = new Date();
  const s = await tx.student.findFirstOrThrow({
    where,
    include: {
      user: { select: { nameEn: true } },
      currentProgram: {
        include: {
          curriculum: {
            where: { active: true },
            include: { course: true },
          },
        },
      },
      priorAttempts: {
        where: { publishedAt: { lte: now } },
        include: {
          band: true,
          course: true,
          batch: { select: { programId: true } },
        },
      },
      terms: {
        include: {
          term: true,
          enrollments: {
            where: {
              status: { in: ["COMPLETED", "WITHDRAWN"] },
              publishedAt: { lte: now },
            },
            include: { course: true, band: true },
          },
        },
      },
    },
  });
  const p = s.currentProgram;
  const asOf = termId
    ? await tx.term.findUniqueOrThrow({ where: { id: termId } })
    : null;
  const max = asOf ? termKey(asOf) : Infinity;
  const rows = [
    ...s.terms.flatMap((t) =>
      t.enrollments.map((e) => ({
        ...e,
        startYear: t.term.startYear,
        season: t.term.season,
        imported: false,
      })),
    ),
    ...s.priorAttempts
      .filter((a) => a.batch.programId === p.id)
      .map((a) => ({
        ...a,
        status: (a.band.code === "W"
          ? "WITHDRAWN"
          : "COMPLETED") as EnrollmentStatus,
        imported: true,
      })),
  ]
    .filter((a) => termKey(a) <= max)
    .sort(
      (a, b) =>
        termKey(b) - termKey(a) || a.course.code.localeCompare(b.course.code),
    );
  const record = summarize([{ enrollments: rows }]);
  const group = [...new Set(rows.map(termKey))].map((key) => {
    const attempts = rows.filter((r) => termKey(r) === key),
      sem = attempts[0]!;
    const g = summarize([{ enrollments: attempts }]);
    return {
      season: sem.season,
      startYear: sem.startYear,
      gpa: g.cgpa?.toFixed(2) ?? null,
      pending: g.unresolved,
      credits: +g.total,
      attempts: attempts.map((a) => ({
        code: a.course.code,
        course: a.course.titleEn,
        credits: +a.credits,
        grade: a.band?.code,
        percentage: a.percentage?.toNumber() ?? null,
        points: a.band?.points.toNumber(),
        mode: a.status === "WITHDRAWN" ? "EXCLUDE" : a.band?.gpaMode,
        scale: a.band?.version,
        imported: a.imported,
        publishedAt: a.publishedAt,
      })),
    };
  });
  const edition = await tx.academicImport.findFirst({
    where: {
      kind: "CURRICULUM",
      programId: p.id,
      cohort: s.admissionYear,
      snapshot: { path: ["package", "coverage"], equals: "FULL" },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const pkg = (edition?.snapshot as { package?: Curriculum } | undefined)
    ?.package;
  const passed = new Set(
    rows.filter((r) => record.passed.has(r.courseId)).map((r) => r.course.code),
  );
  const courses = pkg
    ? pkg.courses.map((c) => ({ code: c.code, credits: c.credits, ...c.plan }))
    : p.curriculum.map((l) => ({
        code: l.course.code,
        credits: +l.course.credits,
        category: l.category,
        mandatory: l.mandatory,
      }));
  const target = pkg?.program.graduationCredits ?? +p.graduationCredits,
    elective = pkg?.program.electiveCredits ?? +p.electiveCredits;
  const policy = planRules(p.graduationRules);
  const credit = (list: typeof courses) => sum(list.map((a) => a.credits));
  const blocks: string[] = [];
  const required = credit(courses.filter((c) => c.mandatory));
  const available = credit(courses.filter((c) => !c.mandatory));
  if (sum([required, elective]) !== target || available < elective)
    blocks.push(
      "Curriculum incomplete. Required and elective credits do not reconcile with the program target.",
    );
  const quotas = sum(Object.values(policy.electives));
  const needsSplit = elective > 0 && quotas !== elective;
  if (needsSplit)
    blocks.push(
      "The faculty must confirm the elective requirements by category.",
    );
  const breakdown = categories.map((category) => {
    const here = courses.filter((c) => c.category === category),
      mandatory = here.filter((c) => c.mandatory),
      options = here.filter((c) => !c.mandatory);
    const missing = mandatory
      .filter((c) => !passed.has(c.code))
      .map((c) => c.code);
    const optional = credit(options.filter((c) => passed.has(c.code))),
      quota = policy.electives[category];
    const earned = sum([
        credit(mandatory.filter((c) => passed.has(c.code))),
        Math.min(quota, optional),
      ]),
      needed = sum([credit(mandatory), quota]);
    if (missing.length) blocks.push(category + " · Pass " + missing.join(", "));
    if (quota > optional)
      blocks.push(
        category +
          " · " +
          sum([quota, -optional]) +
          " elective credits remaining.",
      );
    if (
      (category === "PROJECT" || category === "TRAINING") &&
      !here.some((c) => passed.has(c.code))
    )
      blocks.push(
        category +
          " · " +
          (here.length
            ? "Complete the required activity."
            : "No requirement is mapped in this plan."),
      );
    return {
      category,
      earned,
      needed,
      remaining: sum([needed, -earned]),
      optional,
      quota,
      missing,
    };
  });
  const earned = sum(breakdown.map((a) => a.earned));
  if (record.unresolved)
    blocks.push("Resolve pending grades before graduation.");
  if (!record.cgpa || record.cgpa.lt(policy.minGpa))
    blocks.push(
      record.cgpa
        ? "Minimum CGPA is " + policy.minGpa.toFixed(2) + "."
        : "A final CGPA is required.",
    );
  if (earned < target)
    blocks.push(
      sum([target, -earned]) + " credits remaining toward the program target.",
    );
  const outstanding = await tx.enrollment.count({
    where: {
      studentTerm: {
        studentId,
        term: asOf ? { startsOn: { lte: asOf.startsOn } } : undefined,
      },
      OR: [
        { status: { in: ["PENDING_REVIEW", "ENROLLED", "WAITLISTED"] } },
        {
          finalRevisions: {
            some: { state: { in: ["SUBMITTED", "APPROVED"] } },
          },
        },
        { publishedAt: { gt: now } },
      ],
    },
  });
  if (outstanding)
    blocks.push("Outstanding registrations or unpublished results remain.");
  return {
    name: s.user.nameEn,
    studentNo: s.studentNo,
    program: p.name,
    edition: pkg?.version ?? "Current curriculum",
    cgpa: record.cgpa?.toFixed(2) ?? null,
    pending: record.unresolved,
    countedCredits: +record.total,
    terms: group,
    graduation: {
      eligible: !blocks.length,
      earned,
      target,
      remaining: Math.max(0, sum([target, -earned])),
      elective,
      needsSplit,
      minGpa: policy.minGpa,
      blocks,
      breakdown,
    },
  };
}
