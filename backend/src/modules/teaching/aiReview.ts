import { z } from "zod";
import { audit, type Transaction } from "../../db.ts";
import { uuid, notFound } from "../../http.ts";
import type { Principal } from "../auth/access.ts";
import type { Offering } from "../../generated/prisma/client.ts";
import { model } from "../../grading/protocol.ts";
import { memberScope, requireRule, rosterStudent } from "./common.ts";
import { grade, release } from "./grades.ts";
import { assignment, latestGuide } from "./gradingGuide.ts";
const review = { revision: z.number().int().positive() };
const score = z.number().min(0).max(999999.999).multipleOf(0.001);
export const actionInput = z.discriminatedUnion("action", [
  z.strictObject({ ...review, action: z.literal("SAVE"), score }),
  z.strictObject({ ...review, action: z.literal("REJECT") }),
  z.strictObject({
    ...review,
    action: z.literal("PUBLISH"),
    score,
    confirmed: z.literal(true),
  }),
]);

export async function candidates(
  tx: Transaction,
  gid: string,
  taskId: string,
  actor: Principal,
  enrollmentId?: string,
) {
  const task = await assignment(tx, gid, taskId, actor);
  const guide = await latestGuide(tx, taskId, actor.id);
  const rows = await tx.enrollment.findMany({
    where: {
      id: enrollmentId,
      offeringId: gid,
      ...memberScope(actor),
      sectionId: task.sectionId ?? undefined,
    },
    orderBy: { studentTerm: { student: { studentNo: "asc" } } },
    select: {
      id: true,
      studentTerm: rosterStudent,
      section: { select: { sectionCode: true } },
      status: true,
      finalRevisions: {
        where: { state: { in: ["SUBMITTED", "APPROVED"] } },
        select: { id: true },
        take: 1,
      },
      results: {
        where: { assessmentId: taskId },
        select: {
          id: true,
          revision: true,
          score: true,
          feedback: true,
          submittedAt: true,
          releasedAt: true,
          submissions: {
            orderBy: { version: "desc" },
            take: 1,
            select: {
              id: true,
              version: true,
              fileName: true,
              fileKey: true,
              fileType: true,
            },
          },
        },
      },
    },
  });
  return rows.map((e) => {
    const result = e.results[0],
      receipt = result?.submissions[0];

    const reason = result?.releasedAt
      ? "This mark has been released."
      : e.status !== "ENROLLED" || e.finalRevisions.length
        ? "Course results are locked."
        : result?.score != null || result?.feedback != null
          ? "A manual mark already exists. Continue in manual marking."
          : !result?.submittedAt
            ? "No submission yet."
            : !receipt?.fileKey || receipt.fileType !== "application/pdf"
              ? "The latest submission must contain a PDF. Other submissions can be marked manually."
              : !guide
                ? "Save a private guide first."
                : !guide.maximum.eq(task.maxScore)
                  ? "The maximum changed. Save a new guide."
                  : null;
    return { enrollment: e, task, guide, result, receipt, reason };
  });
}

export async function candidate(
  tx: Transaction,
  gid: string,
  taskId: string,
  eid: string,
  actor: Principal,
) {
  const [entry] = await candidates(tx, gid, taskId, actor, eid);
  if (!entry) throw notFound();
  return entry;
}
export async function reviewItem(
  tx: Transaction,
  g: Offering,
  actor: Principal,
  taskId: string,
  id: string,
  input: z.infer<typeof actionInput>,
) {
  const gid = g.id;
  const activity = await assignment(tx, gid, taskId, actor);
  const item = await tx.aiGradingItem.findFirstOrThrow({
    where: {
      id,
      run: {
        doctorId: actor.id,
        guide: { assessmentId: taskId, authorId: actor.id },
      },
      result: {
        assessmentId: taskId,
        enrollment: {
          offeringId: gid,
          ...memberScope(actor),
          sectionId: activity.sectionId ?? undefined,
        },
      },
    },
    include: { run: true, result: { select: { enrollmentId: true } } },
  });
  if (
    item.decision === "PUBLISHED" &&
    input.action === "PUBLISH" &&
    item.reviewed?.eq(input.score)
  )
    return { id, publishedAt: item.publishedAt };
  requireRule(
    item.run.model === model &&
      item.decision === "READY" &&
      input.revision === item.revision,
    "This suggestion changed. Refresh before reviewing.",
  );

  requireRule(
    !(await tx.aiGradingItem.count({
      where: {
        resultId: item.resultId,
        decision: { in: ["QUEUED", "RUNNING"] },
      },
    })),
    "A batch is still processing this submission.",
  );
  const { task, guide, receipt, result, reason } = await candidate(
    tx,
    gid,
    taskId,
    item.result.enrollmentId,
    actor,
  );
  requireRule(!reason, reason ?? "Unable to review.");
  requireRule(
    guide &&
      guide.id === item.run.guideId &&
      receipt?.id === item.submissionId &&
      result &&
      result.revision === item.resultRevision,
    "The guide, submission or mark changed. Start a fresh review.",
  );
  if (input.action !== "REJECT")
    requireRule(
      task.maxScore.gte(input.score),
      "The mark exceeds the assignment maximum.",
    );
  let publishedAt: Date | undefined;
  if (input.action === "PUBLISH") {
    const saved = await grade(tx, g, actor, taskId, {
      enrollmentId: item.result.enrollmentId,
      revision: item.resultRevision,
      score: input.score,
    });
    const published = await release(tx, g, actor, taskId, {
      resultId: saved.id,
      revision: saved.revision,
    });
    publishedAt = published.releasedAt;
  }
  const updated = await tx.aiGradingItem.update({
    where: { id },
    data: {
      reviewed: input.action === "REJECT" ? undefined : input.score,
      revision: { increment: 1 },
      publishedAt,
      decision:
        input.action === "REJECT"
          ? "REJECTED"
          : publishedAt
            ? "PUBLISHED"
            : "READY",
    },
  });
  await audit(
    tx,
    actor.id,
    "ai_review_" + input.action.toLowerCase(),
    id,
    "ai_item",
  );
  return { id, publishedAt: updated.publishedAt };
}
