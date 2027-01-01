import { randomUUID } from "node:crypto";
import { audit, type Database, type Transaction } from "../../db.ts";
import { ApiError } from "../../http.ts";
import { identity } from "../auth/access.ts";
import { failureMessages, model, type Grader } from "../../grading/protocol.ts";
import { candidate } from "./aiReview.ts";
import { mutate, requireRule } from "./common.ts";
import { questions } from "./gradingGuide.ts";
import { propose } from "./suggestions.ts";

const stale =
  "The guide, student, submission or course changed. Preview a new batch.";
const clearLease = { leaseId: null, leaseUntil: null };
const limit = 3;

// Each process can claim work independently. Only the holder of this lease may
// store a reply. A crash leaves the row recoverable without an in-memory queue.
async function claim(db: Database) {
  const token = randomUUID();
  const rows = await db.$queryRaw<{ id: string }[]>`
  UPDATE ai_grading_items AS i
  SET decision='RUNNING', lease_id=${token}::uuid,
      lease_until=clock_timestamp()+interval '3 minutes',
      attempts=attempts+1, failure=NULL
  WHERE i.id=(SELECT id FROM ai_grading_items
    WHERE (decision='QUEUED' AND available_at<=clock_timestamp())
       OR (decision='RUNNING' AND lease_until<=clock_timestamp())
    ORDER BY available_at,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING i.id`;
  if (!rows[0]) return null;
  return db.aiGradingItem.findFirst({
    where: { id: rows[0].id, leaseId: token },
    include: {
      run: {
        include: {
          doctor: { select: identity },
          guide: {
            select: {
              assessmentId: true,
              authorId: true,
              assessment: { select: { offeringId: true } },
            },
          },
        },
      },
      result: { select: { enrollmentId: true, assessmentId: true } },
    },
  });
}

export async function processOne(db: Database, grader?: Grader) {
  const item = await claim(db);
  if (!item) return false;
  const { doctor: actor, guide } = item.run;
  const gid = guide.assessment.offeringId,
    task = guide.assessmentId;
  const lease = { id: item.id, leaseId: item.leaseId, decision: "RUNNING" };
  const finish = async (
    decision: "STALE" | "FAILED" | "QUEUED",
    failure: string,
  ) => {
    await db.$transaction(async (tx) => {
      const r = await tx.aiGradingItem.updateMany({
        where: lease,
        data: {
          ...clearLease,
          decision,
          failure,
          revision: { increment: 1 },
          availableAt: new Date(Date.now() + item.attempts * 5000),
        },
      });
      if (r.count && failure === failureMessages.quota) {
        // Do not drain a large class against an exhausted key. A doctor can retry
        // the unprocessed items explicitly after quota becomes available.
        await tx.aiGradingItem.updateMany({
          where: { runId: item.runId, decision: "QUEUED" },
          data: { decision: "FAILED", failure, revision: { increment: 1 } },
        });
      }
      if (r.count)
        await audit(
          tx,
          actor.id,
          "ai_job_" + decision.toLowerCase(),
          item.id,
          "ai_item",
        );
    });
  };
  if (item.attempts > limit) {
    await finish("FAILED", failureMessages.worker);
    return true;
  }
  const check = async (tx: Transaction) => {
    requireRule(
      ["DOCTOR", "TA"].includes(actor.role) &&
        guide.authorId === actor.id &&
        item.run.model === model &&
        item.result.assessmentId === task,
      stale,
    );
    await tx.user.findFirstOrThrow({
      where: { id: actor.id, state: "ACTIVE", role: actor.role },
      select: { id: true },
    });
    const current = await candidate(
      tx,
      gid,
      task,
      item.result.enrollmentId,
      actor,
    );
    const { receipt, result, guide: latest, reason } = current;
    requireRule(
      !reason &&
        latest?.id === item.run.guideId &&
        receipt?.fileKey &&
        receipt.id === item.submissionId &&
        result?.id === item.resultId &&
        result.revision === item.resultRevision,
      stale,
    );
    return { guide: latest, answer: receipt.fileKey };
  };
  let outside = false;
  try {
    const input = await mutate(db, actor, gid, async (tx) => {
      const { guide: current, answer } = await check(tx);
      const {
        studentTerm: { student: s },
      } = await tx.enrollment.findUniqueOrThrow({
        where: { id: item.result.enrollmentId },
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
      if (!(await tx.aiGradingItem.count({ where: lease }))) return null;
      return {
        instructions: current.instructions,
        questions: questions.parse(current.questions),
        answer,
        reference: current.fileKey,
        exclude: [
          s.studentNo,
          s.user.nameEn,
          s.user.nameAr ?? "",
          s.user.email,
        ],
      };
    });
    if (!input) return true;
    outside = true;
    const score = await propose(grader, input);
    outside = false;
    await mutate(db, actor, gid, async (tx) => {
      const { guide: latest } = await check(tx);
      requireRule(
        score.suggested.lte(latest.maximum),
        failureMessages.response,
      );
      const previous = await tx.aiGradingItem.findFirst({
        where: {
          resultId: item.resultId,
          submissionId: item.submissionId,
          decision: "READY",
          run: { doctorId: actor.id },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { reviewed: true },
      });
      const reviewed = previous?.reviewed?.lte(latest.maximum)
        ? previous.reviewed
        : null;
      const saved = await tx.aiGradingItem.updateMany({
        where: { ...lease, leaseUntil: { gt: new Date() } },
        data: {
          ...clearLease,
          ...score,
          reviewed,
          decision: "READY",
          revision: { increment: 1 },
        },
      });
      if (!saved.count) return;
      await tx.aiGradingItem.updateMany({
        where: {
          id: { not: item.id },
          resultId: item.resultId,
          decision: "READY",
          run: { doctorId: actor.id },
        },
        data: { decision: "SUPERSEDED", revision: { increment: 1 } },
      });
      await audit(tx, actor.id, "ai_batch_suggest", item.id, "ai_item");
    });
  } catch (error) {
    const known =
      error instanceof ApiError &&
      Object.values(failureMessages).some((v) => v === error.message);
    if (known || outside) {
      const failure = known ? error.message : failureMessages.pdf;
      const transient =
        failure === failureMessages.worker || failure === failureMessages.busy;
      await finish(
        transient && item.attempts < limit ? "QUEUED" : "FAILED",
        failure,
      );
    } else if (
      error instanceof ApiError ||
      (error as { code?: string })?.code === "P2025"
    ) {
      await finish("STALE", stale);
    } else {
      await finish("FAILED", failureMessages.worker);
    }
  }
  return true;
}

// Two concurrent calls at most, including work recovered on API startup.
export function startBatchWorker(db: Database, grader?: Grader) {
  let stopped = false;
  const timers = new Set<NodeJS.Timeout>();
  async function loop() {
    let more = false;
    try {
      more = await processOne(db, grader);
    } catch {
      console.error("Batch grading paused until the next database poll.");
    }
    if (stopped) return;
    const timer = setTimeout(
      () => {
        timers.delete(timer);
        void loop();
      },
      more ? 150 : 2500,
    );
    timers.add(timer);
    timer.unref();
  }
  void loop();
  void loop();
  return () => {
    stopped = true;
    for (const timer of timers) clearTimeout(timer);
  };
}
