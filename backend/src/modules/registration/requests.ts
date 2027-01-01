import { scope, conflict, lockAcademicWrite } from "./common.ts";
export { lockAcademicWrite } from "./common.ts";
import { notice } from "./notices.ts";
import { changeAdmin } from "./changes.ts";
import { reviewQueue } from "./queue.ts";
import { controls } from "./report.ts";
import { Router } from "express";
import { z } from "zod";
import type { Database, Transaction } from "../../db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { RegistrationRequest } from "../../contracts/api.ts";
import { uuid } from "../../http.ts";
import { type Principal } from "../auth/access.ts";
import { evaluate } from "./preview.ts";

const requestInput = z.strictObject({
  termId: uuid,
  waitlist: z.boolean().optional(),
  requestKey: uuid.optional(),
  offeringId: uuid,
  reason: z.string().trim().min(1).max(500).optional(),
});
const note = z.string().trim().min(1).max(500);
const decisionInput = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("APPROVE"), note: note.optional() }),
  z.strictObject({ decision: z.literal("REJECT"), note }),
]);
const selectResult = {
  id: true,
  status: true,
  offeringId: true,
  sectionId: true,
  requestedAt: true,
  registeredAt: true,
  reviewedAt: true,
  decisionNote: true,
} as const;

export async function logRegistration(
  tx: Transaction,
  actorId: string,
  entityId: string,
  action:
    | "manual_enrollment"
    | "request_registration"
    | "approve_registration"
    | "reject_registration",
  status: RegistrationRequest["status"],
  reason?: string,
  previous = "PENDING_REVIEW",
) {
  const review =
    action === "approve_registration" || action === "reject_registration";
  await tx.auditEvent.create({
    data: {
      actorId,
      entityId,
      entityType: "enrollment",
      action,
      oldValue: review ? previous : null,
      newValue: status,
      reason,
    },
  });
}
async function checkEligibility(
  tx: Transaction,
  userId: string,
  termId: string,
  offeringId: string,
  now: Date,
  reviewingId?: string,
  waitlist = false,
) {
  const result = await evaluate(
    tx,
    userId,
    termId,
    offeringId,
    now,
    reviewingId,
  );
  const item = result.offerings[0]!;
  const blocking = item.reasons.filter(
    (r) => r.code !== "LATE_REVIEW_REQUIRED",
  );
  if (waitlist && !item.canWaitlist)
    conflict("Waiting is unavailable. Refresh your registration options.");
  if (!waitlist && blocking.length)
    conflict(blocking.map((r) => r.message).join(" "));
  return { item, late: result.window === "LATE" };
}
export function submitRequest(db: Database, userId: string, body: unknown) {
  const { termId, offeringId, reason, waitlist, requestKey } =
    requestInput.parse(body);
  return db.$transaction(
    async (tx) => {
      await lockAcademicWrite(tx, true);
      if (requestKey)
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${requestKey}::text, 7))`;
      const record = await tx.studentTerm.findFirstOrThrow({
        where: { termId, student: { userId, user: { state: "ACTIVE" } } },
        select: { id: true },
      });
      if (requestKey) {
        const prior = await tx.enrollment.findFirst({
          where: { studentTermId: record.id, requestKey },
          select: { ...selectResult, queuedAt: true, exceptionReason: true },
        });
        if (prior) {
          if (
            prior.offeringId !== offeringId ||
            !!prior.queuedAt !== !!waitlist ||
            (prior.exceptionReason !== null && prior.exceptionReason !== reason)
          )
            conflict("This reference is already in use.");
          const { queuedAt, exceptionReason, ...result } = prior;
          return result;
        }
      }
      const now = new Date();
      const { item, late } = await checkEligibility(
        tx,
        userId,
        termId,
        offeringId,
        now,
        undefined,
        waitlist,
      );
      if (late && !reason) conflict("Explain why the registration is late.");
      const offering = await tx.offering.findUniqueOrThrow({
        where: { id: offeringId },
        select: { courseId: true },
      });
      const row = await tx.enrollment.create({
        data: {
          studentTermId: record.id,
          offeringId,
          courseId: offering.courseId,
          credits: item.course.credits,
          requestedAt: now,
          status: waitlist ? "WAITLISTED" : "PENDING_REVIEW",
          queuedAt: waitlist ? now : null,
          requestKey,
          exceptionReason: late ? reason : null,
        },
        select: selectResult,
      });
      await logRegistration(
        tx,
        userId,
        row.id,
        "request_registration",
        waitlist ? "WAITLISTED" : "PENDING_REVIEW",
        late ? reason : undefined,
      );
      return row;
    },
    { timeout: 20000 },
  );
}
async function decide(
  db: Database,
  actor: Principal,
  id: string,
  body: unknown,
) {
  const input = decisionInput.parse(body);
  return db.$transaction(
    async (tx) => {
      await lockAcademicWrite(tx);
      const request = await tx.enrollment.findFirstOrThrow({
        where: { id, ...scope(actor) },
        select: {
          ...selectResult,
          reviewedBy: true,
          studentTerm: {
            select: {
              termId: true,
              student: {
                select: { userId: true, user: { select: { state: true } } },
              },
            },
          },
        },
      });
      if (!["PENDING_REVIEW", "WAITLISTED"].includes(request.status)) {
        if (
          request.reviewedBy === actor.id &&
          (input.note ?? null) === request.decisionNote &&
          request.status ===
            (input.decision === "APPROVE" ? "ENROLLED" : "REJECTED")
        )
          return tx.enrollment.findUniqueOrThrow({
            where: { id },
            select: selectResult,
          });
        conflict("This request has already been decided.");
      }
      const { student, termId } = request.studentTerm;
      const now = new Date();
      const approved = input.decision === "APPROVE";
      const status = approved ? "ENROLLED" : "REJECTED";
      const data: Prisma.EnrollmentUncheckedUpdateInput = {
        reviewedBy: actor.id,
        reviewedAt: now,
        decisionNote: input.note ?? null,
        status,
      };
      if (approved) {
        if (student.user.state !== "ACTIVE")
          conflict("The student account is inactive.");
        const { item } = await checkEligibility(
          tx,
          student.userId,
          termId,
          request.offeringId,
          now,
          id,
        );
        data.registeredAt = now;
        data.sectionId = item.section?.id ?? null;
        data.credits = item.course.credits;
      }
      const row = await tx.enrollment.update({
        where: { id, status: request.status },
        data,
        select: selectResult,
      });
      await notice(tx, id, id, status, input.note);
      await logRegistration(
        tx,
        actor.id,
        id,
        approved ? "approve_registration" : "reject_registration",
        status,
        input.note,
        request.status,
      );
      return row;
    },
    { timeout: 20000 },
  );
}

// Mounted only under the SUPER_ADMIN / FACULTY_ADMIN guard.
export function registrationAdmin(db: Database) {
  const r = Router();
  r.use(controls(db));
  r.use(changeAdmin(db));
  r.use(reviewQueue(db));
  r.post("/:id/decision", async (req, res) => {
    res.json({
      data: await decide(db, req.actor, uuid.parse(req.params.id), req.body),
    });
  });
  return r;
}
