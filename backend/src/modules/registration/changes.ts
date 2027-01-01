import { Router } from "express";
import { z } from "zod";
import { audit, type Database } from "../../db.ts";
import { uuid, pagination } from "../../http.ts";
import { scope, conflict, lockAcademicWrite } from "./common.ts";
import { changeKind } from "./policy.ts";
import { notice } from "./notices.ts";

const explanation = z.string().trim().min(1).max(500);
const selection = {
  id: true,
  kind: true,
  status: true,
  decisionNote: true,
  reason: true,
} as const;
const studentTerm = {
  include: { student: true, facultyTerm: { include: { term: true } } },
} as const;
export function studentRegistration(db: Database) {
  const r = Router();
  r.post("/:id/cancel", async (req, res) => {
    const id = uuid.parse(req.params.id);
    z.strictObject({}).parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await lockAcademicWrite(tx);
      const where = { id, studentTerm: { student: { userId: req.actor.id } } };
      const row = await tx.enrollment.findFirstOrThrow({
        where,
        select: { id: true, status: true },
      });
      if (row.status === "CANCELLED") return row;
      if (!["PENDING_REVIEW", "WAITLISTED"].includes(row.status))
        conflict("This registration can no longer be cancelled.");
      await audit(
        tx,
        req.actor.id,
        "cancel_registration",
        id,
        "enrollment",
        "Student cancelled " + row.status,
      );
      return tx.enrollment.update({
        where: { id, status: row.status },
        data: { status: "CANCELLED" },
        select: { id: true, status: true },
      });
    });
    res.json({ data });
  });
  r.post("/:id/changes", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z
      .strictObject({
        kind: z.enum(["DROP", "WITHDRAW"]),
        reason: explanation,
        requestKey: uuid,
      })
      .parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await lockAcademicWrite(tx);
      const enrollment = await tx.enrollment.findFirstOrThrow({
        where: { id, studentTerm: { student: { userId: req.actor.id } } },
        include: { studentTerm },
      });
      const prior = await tx.registrationChange.findFirst({
        where: { enrollmentId: id, requestKey: input.requestKey },
        select: selection,
      });
      if (
        !prior &&
        (await tx.resultRevision.count({
          where: { enrollmentId: id, state: { in: ["SUBMITTED", "APPROVED"] } },
        }))
      )
        conflict("The final result is under review.");
      if (prior) {
        if (prior.kind !== input.kind || prior.reason !== input.reason)
          conflict("This request reference is already in use.");
        return prior;
      }
      if (
        enrollment.status !== "ENROLLED" ||
        changeKind(enrollment.studentTerm.facultyTerm, new Date()) !==
          input.kind
      )
        conflict(
          "This change is outside the allowed dates or the enrollment is no longer active.",
        );
      const row = await tx.registrationChange.create({
        data: { ...input, enrollmentId: id },
        select: selection,
      });
      await audit(
        tx,
        req.actor.id,
        "request_" + input.kind.toLowerCase(),
        row.id,
        "registration_change",
        input.reason,
      );
      return row;
    });
    res.status(201).json({ data });
  });
  r.get("/notices", async (req, res) => {
    const { termId } = z.object({ termId: uuid.optional() }).parse(req.query);
    const data = await db.registrationNotice.findMany({
      where: {
        enrollment: {
          studentTerm: { termId, student: { userId: req.actor.id } },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...pagination.parse(req.query),
      select: {
        id: true,
        createdAt: true,
        outcome: true,
        reason: true,
        readAt: true,
        enrollment: {
          select: { course: { select: { code: true, titleEn: true } } },
        },
      },
    });
    res.json({ data });
  });
  r.post("/notices/:id/read", async (req, res) => {
    const id = uuid.parse(req.params.id);
    await db.registrationNotice.updateMany({
      where: {
        id,
        readAt: null,
        enrollment: { studentTerm: { student: { userId: req.actor.id } } },
      },
      data: { readAt: new Date() },
    });
    res.json({ data: { ok: true } });
  });
  return r;
}
export function changeAdmin(db: Database) {
  const r = Router();
  r.post("/:id/change-decision", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { decision, note } = z
      .strictObject({
        decision: z.enum(["APPROVE", "REJECT"]),
        note: explanation,
      })
      .parse(req.body);
    const approved = decision === "APPROVE",
      status = approved ? "APPROVED" : "REJECTED";
    const data = await db.$transaction(async (tx) => {
      await lockAcademicWrite(tx);
      const row = await tx.registrationChange.findFirstOrThrow({
        where: { id, enrollment: scope(req.actor) },
        include: { enrollment: { include: { studentTerm } } },
      });
      if (
        row.status === status &&
        row.reviewedBy === req.actor.id &&
        row.decisionNote === note
      )
        return { id, status };
      if (row.status !== "PENDING_REVIEW")
        conflict("This change has already been decided.");
      const now = new Date(),
        policy = row.enrollment.studentTerm.facultyTerm;
      const outcome = row.kind === "DROP" ? "DROPPED" : "WITHDRAWN";
      if (approved) {
        if (
          row.enrollment.status !== "ENROLLED" ||
          changeKind(policy, now) !== row.kind
        )
          conflict(
            "The change window has closed or the enrollment is no longer active.",
          );
        let result = {};
        if (outcome === "WITHDRAWN") {
          const band = await tx.gradeBand.findFirst({
            where: {
              facultyId: policy.facultyId,
              version: policy.scaleVersion,
              code: "W",
              minPct: null,
            },
          });
          if (!band || band.passes === true)
            conflict("This grade scale has no valid withdrawal band.");
          result = {
            bandId: band.id,
            publishedBy: req.actor.id,
            publishedAt: now,
            percentage: null,
          };
        }
        await tx.enrollment.update({
          where: { id: row.enrollmentId, status: "ENROLLED" },
          data: { status: outcome, ...result },
        });
      }
      await tx.registrationChange.update({
        where: { id, status: "PENDING_REVIEW" },
        data: {
          status,
          reviewedBy: req.actor.id,
          reviewedAt: now,
          decisionNote: note,
        },
      });
      await audit(
        tx,
        req.actor.id,
        decision.toLowerCase() + "_" + row.kind.toLowerCase(),
        id,
        "registration_change",
        note,
      );
      await notice(
        tx,
        row.enrollmentId,
        id,
        approved ? outcome : row.kind + "_REJECTED",
        note,
      );
      return { id, status };
    });
    res.json({ data });
  });
  return r;
}
