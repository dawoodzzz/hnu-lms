import { z } from "zod";
import type { Router } from "express";
import { audit, type Database, type Transaction } from "../../db.ts";
import { uuid, notFound } from "../../http.ts";
import { allow, type Principal } from "../auth/access.ts";
import { model, failureMessages } from "../../grading/protocol.ts";
import { requireGradingOnline } from "../../grading/client.ts";
import { config } from "../../config.ts";
import { assignment, latestGuide } from "./gradingGuide.ts";
import { candidates } from "./aiReview.ts";
import { group, mutate, requireRule, memberScope } from "./common.ts";

const ref = z.strictObject({
  enrollmentId: uuid,
  submissionId: uuid,
  revision: z.number().int().nonnegative(),
});
const choice = z.strictObject({
  id: uuid,
  revision: z.number().int().positive(),
});
const start = z.strictObject({
  scope: z.enum(["SELECTED", "ALL"]),
  guideId: uuid,
  requestKey: uuid,
  anonymousDemo: z.literal(true),
  rows: z.array(ref).min(1).max(2000),
});
const change = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("CANCEL"), discard: z.boolean() }),
  z.strictObject({
    action: z.literal("RETRY"),
    anonymousDemo: z.literal(true),
    rows: z.array(choice).min(1).max(2000),
  }),
  z.strictObject({
    action: z.literal("PUBLISH"),
    confirmed: z.literal(true),
    rows: z
      .array(
        choice.extend({
          score: z.number().min(0).max(999999.999).multipleOf(0.001),
        }),
      )
      .min(1)
      .max(2000),
  }),
]);
const active = ["QUEUED", "RUNNING"];
const changed = "The selection changed. Refresh and review it again.";
const target = (doctorId: string, taskId: string) => ({
  doctorId,
  guide: { authorId: doctorId, assessmentId: taskId },
});
const fingerprint = (rows: z.infer<typeof ref>[]) =>
  rows
    .map((r) => [r.enrollmentId, r.submissionId, r.revision].join("/"))
    .sort()
    .join(",");
async function roster(
  tx: Transaction,
  gid: string,
  task: string,
  actor: Principal,
) {
  const rows = await candidates(tx, gid, task, actor);
  const busy = await tx.aiGradingItem.findMany({
    where: { result: { assessmentId: task }, decision: { in: active } },
    select: { resultId: true, runId: true },
  });
  const jobs = new Map(busy.map((b) => [b.resultId, b.runId]));
  return rows.map(({ enrollment: e, receipt, result, reason }) => {
    const s = e.studentTerm.student;
    const busyRun = result ? jobs.get(result.id) : undefined;
    return {
      enrollmentId: e.id,
      name: s.user.nameEn,
      studentNo: s.studentNo,
      section: e.section?.sectionCode ?? null,
      reason,
      busyRun: busyRun ?? null,
      resultId: result?.id ?? null,
      revision: result?.revision ?? null,
      submissionId: receipt?.id ?? null,
      version: receipt?.version ?? null,
      fileName: receipt?.fileName ?? null,
    };
  });
}
type Roster = Awaited<ReturnType<typeof roster>>;
function unchanged(
  row: Roster[number] | undefined,
  item: {
    submissionId: string;
    resultRevision: number;
    resultId: string;
    runId: string;
  },
) {
  return (
    row &&
    !row.reason &&
    (!row.busyRun || row.busyRun === item.runId) &&
    row.submissionId === item.submissionId &&
    row.resultId === item.resultId &&
    row.revision === item.resultRevision
  );
}
async function overview(
  tx: Transaction,
  actor: Principal,
  gid: string,
  task: string,
  runId?: string,
) {
  const g = await group(tx, actor, gid);
  await assignment(tx, gid, task, actor);
  const uid = actor.id;
  const guide = await latestGuide(tx, task, uid);
  const people = await roster(tx, gid, task, actor);
  const available = new Map(people.map((r) => [r.enrollmentId, r]));
  const history = await tx.aiGradingRun.findMany({
    where: { ...target(uid, task), scope: { not: "ONE" } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      createdAt: true,
      scope: true,
      guide: { select: { version: true } },
      _count: {
        select: {
          items: {
            where: { result: { enrollmentId: { in: [...available.keys()] } } },
          },
        },
      },
    },
  });
  const selected = runId ?? history[0]?.id;
  const header = {
    offline: config.GRADING_OFFLINE,
    roster: people,
    guide: guide ? { version: guide.version, id: guide.id } : null,
    history: history.map((h) => ({
      id: h.id,
      scope: h.scope,
      createdAt: h.createdAt,
      version: h.guide.version,
      count: h._count.items,
    })),
  };
  if (!selected) return { ...header, run: null };
  const run = await tx.aiGradingRun.findFirstOrThrow({
    where: { ...target(uid, task), id: selected, scope: { not: "ONE" } },
    include: {
      guide: { select: { version: true } },
      items: {
        where: { result: { enrollmentId: { in: [...available.keys()] } } },
        orderBy: {
          result: {
            enrollment: { studentTerm: { student: { studentNo: "asc" } } },
          },
        },
        include: {
          result: { select: { enrollmentId: true } },
          submission: { select: { version: true, fileName: true } },
        },
      },
    },
  });
  const prior = await tx.aiGradingItem.findMany({
    where: {
      run: { ...target(uid, task), createdAt: { lt: run.createdAt } },
      resultId: { in: run.items.map((i) => i.resultId) },
      suggested: { not: null },
      decision: { not: "DISCARDED" },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    distinct: ["resultId"],
    select: {
      resultId: true,
      reviewed: true,
      suggested: true,
      run: { select: { guide: { select: { version: true } } } },
      submission: { select: { version: true } },
    },
  });
  const older = new Map(prior.map((i) => [i.resultId, i]));
  const writable =
    g.state === "OPEN" &&
    !g.facultyTerm.archived &&
    !g.facultyTerm.term.archived;
  return {
    ...header,
    run: {
      id: run.id,
      scope: run.scope,
      version: run.guide.version,
      createdAt: run.createdAt,
      rows: run.items.map((i) => {
        const p = available.get(i.result.enrollmentId),
          old = older.get(i.resultId);
        const stale =
          !writable ||
          run.model !== model ||
          guide?.id !== run.guideId ||
          !unchanged(p, i);
        return {
          id: i.id,
          revision: i.revision,
          enrollmentId: i.result.enrollmentId,
          name: p?.name ?? "No longer enrolled",
          studentNo: p?.studentNo ?? "",
          section: p?.section ?? null,
          decision: i.decision,
          attempts: i.attempts,
          failure: i.failure,
          issue:
            i.decision === "FAILED"
              ? (Object.entries(failureMessages).find(
                  ([, text]) => text === i.failure,
                )?.[0] ?? "other")
              : null,
          stale:
            stale &&
            ["READY", "FAILED", "RUNNING", "QUEUED"].includes(i.decision),
          submissionId: p ? i.submissionId : null,
          fileName: i.submission.fileName,
          version: i.submission.version,
          suggested:
            i.decision === "DISCARDED"
              ? null
              : (i.suggested?.toNumber() ?? null),
          reviewed:
            i.decision === "DISCARDED"
              ? null
              : (i.reviewed?.toNumber() ?? null),
          breakdown: i.decision === "DISCARDED" ? [] : i.breakdown,
          previous: old
            ? {
                version: old.run.guide.version,
                submission: old.submission.version,
                suggested: old.suggested?.toNumber(),
                reviewed: old.reviewed?.toNumber() ?? null,
              }
            : null,
        };
      }),
    },
  };
}

export function batchRoutes(r: Router, db: Database, base: string) {
  const doctor = allow("DOCTOR", "TA"),
    path = base + "/batches";
  r.get(path, doctor, async (req, res) => {
    const gid = uuid.parse(req.params.id),
      task = uuid.parse(req.params.task);
    const run = uuid.optional().parse(req.query.run);
    const data = await db.$transaction(
      (tx) => overview(tx, req.actor, gid, task, run),
      { isolationLevel: "RepeatableRead", timeout: 15000 },
    );
    res.json({ data });
  });
  r.post(path, doctor, async (req, res) => {
    requireGradingOnline();
    const gid = uuid.parse(req.params.id),
      task = uuid.parse(req.params.task),
      uid = req.actor.id;
    const v = start.parse(req.body);
    requireRule(
      new Set(v.rows.map((x) => x.enrollmentId)).size === v.rows.length,
      changed,
    );
    const data = await mutate(db, req.actor, gid, async (tx) => {
      await assignment(tx, gid, task, req.actor);
      const prior = await tx.aiGradingRun.findUnique({
        where: {
          doctorId_requestKey: { doctorId: uid, requestKey: v.requestKey },
        },
        include: {
          guide: { select: { assessmentId: true } },
          items: {
            select: {
              submissionId: true,
              resultRevision: true,
              result: { select: { enrollmentId: true } },
            },
          },
        },
      });
      if (prior) {
        requireRule(
          prior.guide.assessmentId === task &&
            prior.guideId === v.guideId &&
            prior.scope === v.scope &&
            fingerprint(v.rows) ===
              fingerprint(
                prior.items.map((i) => ({
                  enrollmentId: i.result.enrollmentId,
                  submissionId: i.submissionId,
                  revision: i.resultRevision,
                })),
              ),
          "This request key was already used.",
        );
        return { id: prior.id };
      }
      const guide = await latestGuide(tx, task, uid);
      requireRule(guide?.id === v.guideId, changed);
      const people = await roster(tx, gid, task, req.actor);
      const eligible = people.filter((p) => !p.reason && !p.busyRun);
      const byId = new Map(eligible.map((p) => [p.enrollmentId, p]));
      if (v.scope === "ALL")
        requireRule(v.rows.length === eligible.length, changed);
      const items = v.rows.map((x) => {
        const p = byId.get(x.enrollmentId);
        requireRule(
          p?.resultId &&
            p.submissionId === x.submissionId &&
            p.revision === x.revision,
          changed,
        );
        return {
          resultId: p.resultId,
          resultRevision: x.revision,
          submissionId: x.submissionId,
          decision: "QUEUED",
          breakdown: [],
        };
      });
      const run = await tx.aiGradingRun.create({
        data: {
          guideId: guide.id,
          doctorId: uid,
          model,
          scope: v.scope,
          requestKey: v.requestKey,
          items: { createMany: { data: items } },
        },
        select: { id: true },
      });
      await audit(
        tx,
        uid,
        "ai_batch_start",
        run.id,
        "ai_run",
        v.scope + " · " + items.length,
      );
      return run;
    });
    res.json({ data });
  });
  r.post(path + "/:run", doctor, async (req, res) => {
    const gid = uuid.parse(req.params.id),
      task = uuid.parse(req.params.task),
      uid = req.actor.id,
      id = uuid.parse(req.params.run);
    const v = change.parse(req.body);
    if (v.action === "RETRY") requireGradingOnline();
    const data = await mutate(db, req.actor, gid, async (tx, g) => {
      const assessment = await assignment(tx, gid, task, req.actor);
      const run = await tx.aiGradingRun.findFirstOrThrow({
        where: { ...target(uid, task), id, scope: { not: "ONE" } },
        include: {
          items: {
            where: {
              result: {
                enrollment: {
                  ...memberScope(req.actor),
                  sectionId: assessment.sectionId ?? undefined,
                },
              },
            },
            include: { result: { select: { enrollmentId: true } } },
          },
        },
      });
      if (v.action === "CANCEL") {
        const cancelled = await tx.aiGradingItem.updateMany({
          where: {
            runId: id,
            id: { in: run.items.map((i) => i.id) },
            decision: { in: active },
          },
          data: {
            decision: "CANCELLED",
            leaseId: null,
            leaseUntil: null,
            failure: null,
            revision: { increment: 1 },
          },
        });
        if (v.discard)
          await tx.aiGradingItem.updateMany({
            where: {
              runId: id,
              id: { in: run.items.map((i) => i.id) },
              decision: "READY",
            },
            data: { decision: "DISCARDED", revision: { increment: 1 } },
          });
        await audit(
          tx,
          uid,
          v.discard ? "ai_batch_discard" : "ai_batch_cancel",
          id,
          "ai_run",
        );
        return { count: cancelled.count };
      }
      const items = new Map(run.items.map((i) => [i.id, i]));
      requireRule(
        new Set(v.rows.map((row) => row.id)).size === v.rows.length,
        changed,
      );
      if (
        v.action === "PUBLISH" &&
        v.rows.every((row) => {
          const i = items.get(row.id);
          return (
            i?.decision === "PUBLISHED" &&
            i.revision === row.revision + 1 &&
            i.reviewed?.eq(row.score)
          );
        })
      )
        return { count: v.rows.length };
      const current = await latestGuide(tx, task, uid);
      requireRule(current?.id === run.guideId && run.model === model, changed);
      const rows = new Map(
        (await roster(tx, gid, task, req.actor)).map((p) => [
          p.enrollmentId,
          p,
        ]),
      );
      for (const row of v.rows) {
        const i = items.get(row.id);
        if (!i) throw notFound();
        const p = rows.get(i.result.enrollmentId);
        requireRule(
          i.revision === row.revision && unchanged(p, i) && !p?.busyRun,
          changed,
        );
        if (v.action === "RETRY") requireRule(i.decision === "FAILED", changed);
        else {
          requireRule(
            i.decision === "READY" &&
              "score" in row &&
              assessment.maxScore.gte(row.score) &&
              (i.reviewed ?? i.suggested)?.eq(row.score),
            changed,
          );
        }
      }
      const selectedIds = v.rows.map((r) => r.id);
      if (v.action === "RETRY") {
        const retry = await tx.aiGradingItem.updateMany({
          where: { runId: id, id: { in: selectedIds }, decision: "FAILED" },
          data: {
            decision: "QUEUED",
            attempts: 0,
            availableAt: new Date(),
            failure: null,
            revision: { increment: 1 },
          },
        });
        requireRule(retry.count === v.rows.length, changed);
      } else {
        // All rows were revalidated under the same offering lock as grade() and release().
        // Two set-based writes keep a large class inside the transaction time budget.

        const selected = JSON.stringify(selectedIds),
          at = new Date();
        const released = await tx.$executeRaw`
          UPDATE assessment_results AS r
          SET score=coalesce(i.reviewed,i.suggested),graded_by=${uid}::uuid,
              released_at=${at},revision=r.revision+2
          FROM ai_grading_items i
          WHERE i.run_id=${id}::uuid AND i.decision='READY'
          AND i.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${selected}::jsonb))
          AND r.id=i.result_id AND r.assessment_id=${task}::uuid
          AND r.revision=i.result_revision AND r.submitted_at IS NOT NULL
          AND r.score IS NULL AND r.feedback IS NULL AND r.released_at IS NULL`;
        requireRule(released === v.rows.length, changed);
        const recorded = await tx.$executeRaw`
          UPDATE ai_grading_items SET decision='PUBLISHED',published_at=${at},
            reviewed=coalesce(reviewed,suggested),revision=revision+1
          WHERE run_id=${id}::uuid AND decision='READY'
          AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(${selected}::jsonb))`;
        requireRule(recorded === v.rows.length, changed);
        await tx.auditEvent.createMany({
          data: v.rows.flatMap((row) => {
            const ref = {
              actorId: uid,
              entityId: items.get(row.id)!.resultId,
              entityType: "assessment_result",
            };
            return [
              { ...ref, action: "grade_item", newValue: String(row.score) },
              { ...ref, action: "release_mark" },
              {
                actorId: uid,
                entityId: row.id,
                entityType: "ai_item",
                action: "ai_review_publish",
              },
            ];
          }),
        });
      }
      await audit(
        tx,
        uid,
        "ai_batch_" + v.action.toLowerCase(),
        id,
        "ai_run",
        String(v.rows.length),
      );
      return { count: v.rows.length };
    });
    res.json({ data });
  });
}
