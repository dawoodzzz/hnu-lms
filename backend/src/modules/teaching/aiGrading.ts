import type { Router } from "express";
import { requireGradingOnline } from "../../grading/client.ts";
import { config } from "../../config.ts";
import { z } from "zod";
import { audit, type Database, type Transaction } from "../../db.ts";
import { uuid } from "../../http.ts";
import { allow } from "../auth/access.ts";
import { group, mutate, requireRule } from "./common.ts";
import { actionInput, candidate, reviewItem } from "./aiReview.ts";
import { batchRoutes } from "./aiBatch.ts";
import {
  assignment,
  describeGuide,
  guideFile,
  questions,
  saveGuide,
} from "./gradingGuide.ts";
import { propose, once } from "./suggestions.ts";
import { model, failureMessages } from "../../grading/protocol.ts";
import { ApiError } from "../../http.ts";

const startInput = z.strictObject({
  anonymousDemo: z.literal(true),
  enrollmentId: uuid,
  guideId: uuid,
  submissionId: uuid,
  revision: z.number().int().nonnegative(),
  requestKey: uuid,
});
const itemFields = {
  id: true,
  decision: true,
  revision: true,
  createdAt: true,
  publishedAt: true,
  resultRevision: true,
  submissionId: true,
  breakdown: true,
  reviewed: true,
  suggested: true,
  run: {
    select: {
      guideId: true,
      model: true,
      guide: { select: { version: true } },
    },
  },
  submission: { select: { version: true } },
} as const;

export function aiGrading(r: Router, db: Database, item: string) {
  const doctor = allow("DOCTOR", "TA"),
    base = item + "/ai";
  batchRoutes(r, db, base);
  r.get(base + "/guides", doctor, async (req, res) => {
    const gid = uuid.parse(req.params.id),
      taskId = uuid.parse(req.params.task);
    const data = await db.$transaction(
      async (tx) => {
        await group(tx, req.actor, gid);
        await assignment(tx, gid, taskId, req.actor);
        const guides = await tx.aiGradingGuide.findMany({
          where: { assessmentId: taskId, authorId: req.actor.id },
          orderBy: { version: "desc" },
        });
        return guides.map(describeGuide);
      },
      { isolationLevel: "RepeatableRead" },
    );
    res.json({ data });
  });
  r.post(base + "/guides", doctor, async (req, res) => {
    await saveGuide(db, req, res);
  });
  r.get(base + "/guides/:guide/file", doctor, async (req, res) => {
    await guideFile(db, req, res);
  });
  r.get(base + "/review/:enrollment", doctor, async (req, res) => {
    const gid = uuid.parse(req.params.id),
      taskId = uuid.parse(req.params.task),
      eid = uuid.parse(req.params.enrollment);
    const data = await db.$transaction(
      async (tx) => {
        const g = await group(tx, req.actor, gid);
        const { guide, result, receipt, reason } = await candidate(
          tx,
          gid,
          taskId,
          eid,
          req.actor,
        );
        const last = result
          ? await tx.aiGradingItem.findFirst({
              where: {
                resultId: result.id,
                decision: { in: ["READY", "PUBLISHED", "REJECTED"] },
                run: {
                  doctorId: req.actor.id,
                  guide: { assessmentId: taskId, authorId: req.actor.id },
                },
              },
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              select: itemFields,
            })
          : null;
        const stale =
          !!last &&
          last.decision === "READY" &&
          (last.run.model !== model ||
            last.run.guideId !== guide?.id ||
            last.submissionId !== receipt?.id ||
            last.resultRevision !== result?.revision ||
            !!reason);
        const writable =
          g.state === "OPEN" &&
          !g.facultyTerm.archived &&
          !g.facultyTerm.term.archived;
        return {
          offline: config.GRADING_OFFLINE,
          reason: writable ? reason : "This course group is read-only.",
          guideId: guide?.id ?? null,
          revision: result?.revision ?? null,
          pdf:
            receipt?.fileType === "application/pdf" && receipt.fileKey
              ? {
                  id: receipt.id,
                  version: receipt.version,
                  name: receipt.fileName,
                }
              : null,
          proposal: last
            ? {
                id: last.id,
                revision: last.revision,
                decision: last.decision,
                createdAt: last.createdAt,
                guideVersion: last.run.guide.version,
                submissionVersion: last.submission.version,
                stale,
                breakdown: last.breakdown,
                suggested: last.suggested!.toNumber(),
                reviewed: last.reviewed?.toNumber() ?? null,
              }
            : null,
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
    res.json({ data });
  });
  r.post(base + "/start", doctor, async (req, res) => {
    requireGradingOnline();
    const gid = uuid.parse(req.params.id),
      taskId = uuid.parse(req.params.task),
      input = startInput.parse(req.body);
    const actor = req.actor;
    const prepare = async (tx: Transaction) => {
      await tx.user.findFirstOrThrow({
        where: { id: actor.id, state: "ACTIVE", role: actor.role },
        select: { id: true },
      });
      const { reason, guide, receipt, result } = await candidate(
        tx,
        gid,
        taskId,
        input.enrollmentId,
        actor,
      );
      const existing = await tx.aiGradingRun.findUnique({
        where: {
          doctorId_requestKey: {
            doctorId: actor.id,
            requestKey: input.requestKey,
          },
        },
        include: { items: true },
      });
      if (existing) {
        const previous = existing.items[0];
        requireRule(
          existing.scope === "ONE" &&
            previous &&
            previous.resultId === result?.id &&
            previous.submissionId === input.submissionId &&
            previous.resultRevision === input.revision &&
            existing.guideId === input.guideId,
          "This request key was already used.",
        );
        return { kind: "existing" as const, id: previous.id };
      }
      requireRule(!reason, reason ?? "Unable to start grading.");
      requireRule(
        !(await tx.aiGradingItem.count({
          where: {
            resultId: result!.id,
            decision: { in: ["QUEUED", "RUNNING"] },
          },
        })),
        "This submission is already in a batch. Open Batch grading to see its progress.",
      );
      requireRule(
        guide &&
          guide.id === input.guideId &&
          receipt?.fileKey &&
          receipt.id === input.submissionId &&
          result &&
          result.revision === input.revision,
        "The guide or submission changed. Refresh and review again.",
      );
      const active = await tx.aiGradingItem.findFirst({
        where: {
          resultId: result.id,
          submissionId: receipt.id,
          resultRevision: result.revision,
          decision: "READY",
          run: { doctorId: actor.id, guideId: guide.id, model },
        },
      });
      if (active) return { kind: "existing" as const, id: active.id };
      const {
        studentTerm: { student },
      } = await tx.enrollment.findUniqueOrThrow({
        where: { id: input.enrollmentId },
        select: {
          studentTerm: {
            select: {
              student: {
                select: {
                  studentNo: true,
                  user: { select: { nameEn: true, nameAr: true, email: true } },
                },
              },
            },
          },
        },
      });
      return {
        kind: "new" as const,
        guide,
        result,
        answer: receipt.fileKey,
        reference: guide.fileKey,
        exclude: [
          student.studentNo,
          student.user.nameEn,
          student.user.nameAr ?? "",
          student.user.email,
        ],
      };
    };
    const snapshot = await mutate(db, actor, gid, prepare);
    if (snapshot.kind === "existing")
      return void res.json({ data: { id: snapshot.id } });
    const dedupe = [
      actor.id,
      gid,
      taskId,
      snapshot.result.id,
      input.submissionId,
      input.guideId,
      input.revision,
    ].join("/");
    const data = await once(dedupe, async () => {
      let suggestion;
      try {
        suggestion = await propose(req.app.locals.grading, {
          ...snapshot,
          instructions: snapshot.guide.instructions,
          questions: questions.parse(snapshot.guide.questions),
        });
        requireRule(
          suggestion.suggested.lte(snapshot.guide.maximum),
          failureMessages.response,
        );
      } catch (error) {
        await audit(
          db,
          actor.id,
          "ai_grade_failed",
          snapshot.result.id,
          "assessment_result",
        );
        if (error instanceof ApiError) throw error;
        throw new ApiError(
          409,
          "Could not verify the PDFs. Review the files or mark manually.",
        );
      }
      // No transaction or grade lock stays open while the provider is working.
      return mutate(db, actor, gid, async (tx) => {
        const current = await prepare(tx);
        if (current.kind === "existing") return { id: current.id };
        requireRule(
          current.result.id === snapshot.result.id &&
            current.answer === snapshot.answer,
          "The submission changed during grading. Refresh and try again.",
        );
        const run = await tx.aiGradingRun.create({
          data: {
            guideId: current.guide.id,
            doctorId: actor.id,
            requestKey: input.requestKey,
            model,
          },
        });
        const saved = await tx.aiGradingItem.create({
          data: {
            runId: run.id,
            resultId: current.result.id,
            resultRevision: current.result.revision,
            submissionId: input.submissionId,
            ...suggestion,
          },
        });
        await audit(tx, actor.id, "propose_ai_grade", saved.id, "ai_item");
        return { id: saved.id };
      });
    });
    res.json({ data });
  });
  r.post(base + "/items/:proposal", doctor, async (req, res) => {
    const gid = uuid.parse(req.params.id),
      taskId = uuid.parse(req.params.task),
      id = uuid.parse(req.params.proposal);
    const input = actionInput.parse(req.body),
      actor = req.actor;
    const data = await mutate(db, actor, gid, async (tx, g) => {
      return reviewItem(tx, g, actor, taskId, id, input);
    });
    res.json({ data });
  });
}
