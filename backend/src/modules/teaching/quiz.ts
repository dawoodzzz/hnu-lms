import { z } from "zod";
import { Prisma, type Offering } from "../../generated/prisma/client.ts";
import type { Database, Transaction } from "../../db.ts";
import { audit } from "../../db.ts";
import { uuid } from "../../http.ts";
import type { Principal } from "../auth/access.ts";
import {
  student,
  taskFor,
  resultInclude,
  checkOpen,
  requireRule,
  type Task,
  type Result,
} from "./common.ts";

const quizInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("START") }),
  z.strictObject({
    action: z.enum(["SAVE", "SUBMIT"]),
    revision: z.number().int().nonnegative(),
    answers: z
      .array(
        z.strictObject({ questionId: uuid, response: z.string().max(6000) }),
      )
      .max(100),
  }),
]);
const clean = (v: string) => v.trim().normalize("NFC").toLocaleLowerCase("en");
async function finish(
  tx: Transaction,
  t: Task,
  row: Result,
  at: Date,
  actorId: string | null,
) {
  if (row.submittedAt) return;
  let score = new Prisma.Decimal(0),
    pending = false;
  for (const q of t.questions) {
    const answer = row.answers.find((a) => a.questionId === q.id);
    const response = answer?.response ?? "";
    const manual = q.kind === "WRITTEN" || !q.answerKey;
    const awarded = manual
      ? null
      : clean(response) === clean(q.answerKey!)
        ? q.points
        : new Prisma.Decimal(0);
    if (awarded === null) pending = true;
    else score = score.add(awarded);
    if (answer)
      await tx.quizAnswer.update({
        where: { id: answer.id },
        data: { awarded },
      });
    else
      await tx.quizAnswer.create({
        data: { questionId: q.id, resultId: row.id, response, awarded },
      });
  }
  await tx.assessmentResult.update({
    where: { id: row.id, submittedAt: null },
    data: {
      submittedAt: at,
      score: pending ? null : score,
      revision: { increment: 1 },
    },
  });
  await audit(
    tx,
    actorId,
    actorId ? "submit_quiz" : "expire_quiz",
    row.id,
    "assessment_result",
  );
}
export async function expireQuizzes(db: Database, offeringId?: string) {
  const due = await db.assessmentResult.findMany({
    where: {
      submittedAt: null,
      deadlineAt: { lte: new Date() },
      assessment: { kind: "QUIZ", offeringId },
    },
    select: { id: true, assessment: { select: { offeringId: true } } },
    orderBy: { deadlineAt: "asc" },
    take: 100,
  });
  for (const d of due)
    await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM offerings WHERE id=${d.assessment.offeringId}::uuid FOR UPDATE`;
        const row = await tx.assessmentResult.findUnique({
          where: { id: d.id },
          include: resultInclude,
        });
        if (
          row?.deadlineAt &&
          !row.submittedAt &&
          row.deadlineAt <= new Date()
        ) {
          const t = await tx.assessment.findUniqueOrThrow({
            where: { id: row.assessmentId },
            include: { questions: true },
          });
          await finish(tx, t, row, row.deadlineAt, null);
        }
      },
      { timeout: 20000 },
    );
}
export function startQuizClock(db: Database) {
  let busy = false;
  async function check() {
    if (busy) return;
    busy = true;
    try {
      await expireQuizzes(db);
    } catch {
      console.error("Could not finish expired quizzes. Retrying.");
    } finally {
      busy = false;
    }
  }
  void check();
  return setInterval(check, 10000).unref();
}
export async function quiz(
  tx: Transaction,
  g: Offering,
  actor: Principal,
  id: string,
  body: unknown,
) {
  const input = quizInput.parse(body);
  const enrollment = await student(tx, actor, g.id);
  requireRule(
    !(await tx.resultRevision.count({
      where: {
        enrollmentId: enrollment.id,
        state: { in: ["SUBMITTED", "APPROVED"] },
      },
    })),
    "The course result is under review.",
  );
  const task = await taskFor(tx, g.id, id, actor);
  requireRule(
    task.kind === "QUIZ" &&
      task.timeLimitMin &&
      task.closesAt &&
      task.questions.length,
    "Invalid quiz.",
  );
  const key = { enrollmentId: enrollment.id, assessmentId: id };
  const where = { enrollmentId_assessmentId: key };
  let row = await tx.assessmentResult.findUnique({
    where,
    include: resultInclude,
  });
  const now = new Date();
  if (row?.submittedAt)
    return {
      id: row.id,
      submittedAt: row.submittedAt,
      revision: row.revision,
      closed: true,
    };
  if (row?.deadlineAt && now >= row.deadlineAt) {
    await finish(tx, task, row, row.deadlineAt, null);
    return {
      id: row.id,
      submittedAt: row.deadlineAt,
      closed: true,
      revision: row.revision + 1,
    };
  }
  checkOpen(task, now);
  if (input.action === "START") {
    if (!row) {
      const deadlineAt = new Date(
        Math.min(+task.closesAt, +now + task.timeLimitMin * 60000),
      );
      row = await tx.assessmentResult.create({
        data: { ...key, startedAt: now, deadlineAt },
        include: resultInclude,
      });
      await audit(tx, actor.id, "start_quiz", row.id, "assessment_result");
    }
    return {
      id: row.id,
      startedAt: row.startedAt,
      deadlineAt: row.deadlineAt,
      revision: row.revision,
    };
  }
  requireRule(row?.startedAt && row.deadlineAt, "Start the quiz first.");
  requireRule(
    row.revision === input.revision,
    "Another tab saved this attempt. Reload before editing.",
  );
  requireRule(
    new Set(input.answers.map((a) => a.questionId)).size ===
      input.answers.length,
    "Duplicate answers.",
  );
  for (const a of input.answers) {
    const q = task.questions.find((q) => q.id === a.questionId);
    requireRule(q, "This question is outside the attempt.");
    if (a.response && q.kind === "MULTIPLE_CHOICE")
      requireRule(
        q.choices.includes(a.response),
        "Choose one of the listed options.",
      );
    if (a.response && q.kind === "TRUE_FALSE")
      requireRule(
        ["true", "false"].includes(a.response),
        "Choose true or false.",
      );
    const ids = { resultId: row.id, questionId: q.id };
    await tx.quizAnswer.upsert({
      where: { resultId_questionId: ids },
      create: { ...ids, response: a.response },
      update: { response: a.response },
    });
  }
  if (input.action === "SUBMIT") {
    const saved = await tx.assessmentResult.findUniqueOrThrow({
      where,
      include: resultInclude,
    });
    await finish(tx, task, saved, now, actor.id);
  } else
    await tx.assessmentResult.update({
      where,
      data: { revision: { increment: 1 } },
    });
  return {
    id: row.id,
    revision: row.revision + 1,
    submittedAt: input.action === "SUBMIT" ? now : null,
    deadlineAt: row.deadlineAt,
  };
}
