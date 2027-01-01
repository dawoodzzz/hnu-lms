import { z } from "zod";
import { Prisma, type Offering } from "../../generated/prisma/client.ts";
import { audit, type Transaction } from "../../db.ts";
import { uuid } from "../../http.ts";
import type { Principal } from "../auth/access.ts";
import {
  activityScope,
  memberScope,
  rosterStudent,
  group,
  taskFor,
  taskInclude,
  resultInclude,
  requireRule,
  isWork,
  type Result,
  type Task,
} from "./common.ts";

function visible(row: Result, staff: boolean) {
  const show = staff || !!(row.releasedAt && row.releasedAt <= new Date());
  return {
    id: row.id,
    startedAt: row.startedAt,
    deadlineAt: row.deadlineAt,
    submittedAt: row.submittedAt,
    revision: row.revision,
    score: show ? (row.score?.toNumber() ?? null) : null,
    feedback: show ? row.feedback : null,
    releasedAt: show ? row.releasedAt : null,
    response: row.response,
    locked: !!row.releasedAt || row.score !== null,
    answers: row.answers.map((a) => ({
      questionId: a.questionId,
      response: a.response,
      awarded: show ? (a.awarded?.toNumber() ?? null) : null,
    })),
    submissions: row.submissions.map(
      ({ id, createdAt, version, fileName, fileSize, response }) => ({
        id,
        createdAt,
        version,
        fileName,
        fileSize,
        response,
      }),
    ),
  };
}
function describe(a: Task, staff: boolean, own?: Result) {
  const now = new Date();
  const keys =
    staff ||
    !!(
      own?.releasedAt &&
      own.releasedAt <= now &&
      a.closesAt &&
      a.closesAt <= now
    );
  const started = staff || !!own?.startedAt;
  return {
    id: a.id,
    title: a.title,
    publishedAt: a.publishedAt,
    kind: a.kind,
    sectionId: a.sectionId,
    maxScore: a.maxScore.toNumber(),
    instructions: a.instructions,
    opensAt: a.opensAt,
    dueAt: a.dueAt,
    closesAt: a.closesAt,
    timeLimitMin: a.timeLimitMin,
    questions: !started
      ? []
      : a.questions.map((q) => ({
          id: q.id,
          position: q.position,
          kind: q.kind,
          prompt: q.prompt,
          choices: q.choices,
          points: q.points.toNumber(),
          ...(keys ? { answerKey: q.answerKey } : {}),
        })),
    questionCount: a.questions.length,
    result: own ? visible(own, staff) : null,
  };
}
export async function summary(tx: Transaction, actor: Principal, id: string) {
  const g = await group(tx, actor, id);
  const doctor = actor.role === "DOCTOR",
    staff = doctor || actor.role === "TA";
  const member =
    actor.role === "STUDENT"
      ? await tx.enrollment.findFirstOrThrow({
          where: { offeringId: id, ...memberScope(actor) },
          select: {
            id: true,
            status: true,
            finalRevisions: {
              where: { state: { in: ["SUBMITTED", "APPROVED"] } },
              select: { id: true },
            },
          },
        })
      : null;
  const tasks = await tx.assessment.findMany({
    where: {
      offeringId: id,
      ...activityScope(actor),
    },
    include: {
      ...taskInclude,
      _count: {
        select: { results: { where: { enrollment: memberScope(actor) } } },
      },
    },
    // Later publications should not replace the default activity while a student types.
    orderBy: doctor
      ? [{ createdAt: "asc" }, { id: "asc" }]
      : [{ publishedAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  const work = member
    ? await tx.assessmentResult.findMany({
        where: { enrollmentId: member.id, assessment: { offeringId: id } },
        include: resultInclude,
      })
    : [];
  const history = doctor
    ? await tx.auditEvent.findMany({
        where: { entityType: "grading_plan", entityId: id },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          action: true,
          reason: true,
          oldValue: true,
          newValue: true,
          createdAt: true,
        },
      })
    : [];
  return {
    state: g.gradingState,
    revision: g.gradingRevision,
    now: new Date(),
    history,
    writable:
      g.state === "OPEN" &&
      !g.facultyTerm.archived &&
      !g.facultyTerm.term.archived &&
      (!member ||
        (member.status === "ENROLLED" && !member.finalRevisions.length)),
    items: tasks.map((a) => ({
      ...describe(
        a,
        staff,
        work.find((r) => r.assessmentId === a.id),
      ),
      ...(staff
        ? {
            hasResults: a._count.results > 0,
            canManage: doctor || (a.createdBy === actor.id && !!a.sectionId),
          }
        : {}),
    })),
  };
}
export async function roster(
  tx: Transaction,
  actor: Principal,
  gid: string,
  id: string,
) {
  await group(tx, actor, gid);
  const task = await taskFor(tx, gid, id, actor);
  const people = await tx.enrollment.findMany({
    where: {
      offeringId: gid,
      ...memberScope(actor),
      sectionId: task.sectionId ?? undefined,
    },
    orderBy: { studentTerm: { student: { studentNo: "asc" } } },
    select: {
      id: true,
      studentTerm: rosterStudent,
      status: true,
      finalRevisions: {
        where: { state: { in: ["SUBMITTED", "APPROVED"] } },
        select: { id: true },
      },
      section: { select: { sectionCode: true } },
      results: { where: { assessmentId: id }, include: resultInclude },
    },
  });
  return people.map(
    ({ id, studentTerm, section, results, status, finalRevisions }) => ({
      id,
      locked: status === "COMPLETED" || finalRevisions.length > 0,
      studentNo: studentTerm.student.studentNo,
      name: studentTerm.student.user.nameEn,
      section: section?.sectionCode ?? null,
      result: results[0] ? visible(results[0], true) : null,
    }),
  );
}
const score = z.number().min(0).max(999999.999).multipleOf(0.001);
const gradeInput = z.strictObject({
  enrollmentId: uuid,
  revision: z.number().int().nonnegative(),
  score: score.optional(),
  feedback: z.string().trim().max(3000).default(""),
  marks: z
    .array(z.strictObject({ questionId: uuid, awarded: score }))
    .max(100)
    .default([]),
});
export async function grade(
  tx: Transaction,
  g: Offering,
  actor: Principal,
  id: string,
  body: unknown,
) {
  const input = gradeInput.parse(body);
  const task = await taskFor(tx, g.id, id, actor);
  const enrollment = await tx.enrollment.findFirstOrThrow({
    where: {
      id: input.enrollmentId,
      offeringId: g.id,
      ...memberScope(actor),
      sectionId: task.sectionId ?? undefined,
      status: "ENROLLED",
      finalRevisions: { none: { state: { in: ["SUBMITTED", "APPROVED"] } } },
    },
  });
  const key = { assessmentId: id, enrollmentId: enrollment.id };
  const where = { enrollmentId_assessmentId: key };
  const row = await tx.assessmentResult.findUnique({
    where,
    include: resultInclude,
  });
  requireRule(!row?.releasedAt, "This mark has already been released.");
  requireRule(
    (row?.revision ?? 0) === input.revision,
    "The submission or grade changed. Refresh and review again.",
  );
  let value = input.score;
  if (task.kind === "QUIZ" && task.questions.length) {
    requireRule(row?.submittedAt, "Wait for the attempt to finish.");
    requireRule(
      input.score === undefined && input.marks.length === task.questions.length,
      "Mark each question separately.",
    );
    let total = new Prisma.Decimal(0);
    for (const q of task.questions) {
      const mark = input.marks.find((m) => m.questionId === q.id);
      requireRule(
        mark && q.points.gte(mark.awarded),
        "Enter a valid mark for every question.",
      );
      const ids = { resultId: row.id, questionId: q.id };
      await tx.quizAnswer.upsert({
        where: { resultId_questionId: ids },
        create: { ...ids, response: "", awarded: mark.awarded },
        update: { awarded: mark.awarded },
      });
      total = total.add(mark.awarded);
    }
    value = total.toNumber();
  } else {
    requireRule(!input.marks.length, "This activity has no questions.");
    if (isWork(task))
      requireRule(
        row?.submittedAt ||
          (task.closesAt && task.closesAt <= new Date() && value === 0),
        "Wait for a submission or record a missing submission as zero after closing.",
      );
  }
  requireRule(
    value !== undefined && task.maxScore.gte(value),
    "Enter a score between zero and the maximum.",
  );
  const values = {
    score: value,
    feedback: input.feedback || null,
    gradedBy: actor.id,
  };
  const saved = await tx.assessmentResult.upsert({
    where,
    create: { ...key, ...values, revision: 1 },
    update: { ...values, revision: { increment: 1 } },
  });
  await tx.auditEvent.create({
    data: {
      action: "grade_item",
      actorId: actor.id,
      entityType: "assessment_result",
      entityId: saved.id,
      oldValue: row?.score?.toString() ?? null,
      newValue: String(value),
    },
  });
  return { id: saved.id, revision: saved.revision };
}
const publication = z.strictObject({
  resultId: uuid,
  revision: z.number().int().nonnegative(),
});
export async function publishSaved(
  tx: Transaction,
  g: Offering,
  actor: Principal,
  id: string,
  body: unknown,
) {
  const { rows } = z
    .strictObject({ rows: z.array(publication).min(1).max(800) })
    .parse(body);
  const task = await taskFor(tx, g.id, id, actor);
  const releasedAt = new Date();
  // Check the entire reviewed selection in a single write. A stale or out-of-scope
  // row fails the transaction, so a partial release is never visible.
  const updated = await tx.assessmentResult.updateMany({
    where: {
      assessmentId: id,
      releasedAt: null,
      score: { not: null },
      OR: rows.map((r) => ({ id: r.resultId, revision: r.revision })),
      enrollment: {
        ...memberScope(actor),
        offeringId: g.id,
        sectionId: task.sectionId ?? undefined,
        status: "ENROLLED",
        finalRevisions: { none: { state: { in: ["SUBMITTED", "APPROVED"] } } },
      },
    },
    data: { releasedAt, revision: { increment: 1 } },
  });
  requireRule(
    updated.count === rows.length,
    "Marks or permissions changed. Refresh the roster and review the saved marks again.",
  );
  await tx.auditEvent.createMany({
    data: rows.map((row) => ({
      actorId: actor.id,
      action: "release_mark",
      entityType: "assessment_result",
      entityId: row.resultId,
    })),
  });
  return { count: updated.count, releasedAt };
}
export async function release(
  tx: Transaction,
  g: Offering,
  actor: Principal,
  id: string,
  body: unknown,
) {
  const { resultId, revision } = publication.parse(body);
  const task = await taskFor(tx, g.id, id, actor);
  const row = await tx.assessmentResult.findFirstOrThrow({
    where: {
      id: resultId,
      assessmentId: id,
      enrollment: {
        ...memberScope(actor),
        sectionId: task.sectionId ?? undefined,
        offeringId: g.id,
        status: "ENROLLED",
        finalRevisions: { none: { state: { in: ["SUBMITTED", "APPROVED"] } } },
      },
    },
  });
  if (row.releasedAt) return { releasedAt: row.releasedAt };
  requireRule(
    row.revision === revision && row.score !== null,
    "Review the latest mark before release.",
  );
  const releasedAt = new Date();
  await tx.assessmentResult.update({
    where: { id: row.id },
    data: { releasedAt, revision: { increment: 1 } },
  });
  await audit(tx, actor.id, "release_mark", row.id, "assessment_result");
  return { releasedAt };
}
