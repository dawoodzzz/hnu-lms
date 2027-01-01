import { z } from "zod";
import { staffMeeting, isOpen } from "./smartAttendance.ts";
import { campusStatus } from "./campus.ts";
import { uuid, notFound } from "../../http.ts";
import type { Database, Transaction } from "../../db.ts";
import { type Principal, sectionScope } from "../auth/access.ts";
import { campusTime } from "../academics/schedule.ts";
import {
  mutate,
  memberScope,
  rosterStudent,
  group,
  nowCairo,
  requireRule,
} from "./common.ts";
const mark = z.enum(["PRESENT", "LATE", "ABSENT", "EXCUSED"]);
const single = z.strictObject({
  enrollmentId: uuid,
  mark,
  heldOn: z.iso.date(),
  reason: z.string().trim().min(3).max(500).optional(),
});
const bulk = z.strictObject({
  revision: z.number().int().nonnegative().optional(),
  meetingId: uuid,
  heldOn: z.iso.date(),
  reason: z.string().trim().min(3).max(500).optional(),
  rows: z
    .array(
      z.strictObject({ enrollmentId: uuid, mark, previous: mark.nullable() }),
    )
    .min(1)
    .max(800),
});
export async function record(
  db: Database,
  actor: Principal,
  body: unknown,
  meetingId?: string,
  expectedGroup?: string,
) {
  const legacy = meetingId ? single.parse(body) : null;
  const data = legacy
    ? {
        ...legacy,
        meetingId: meetingId!,
        rows: [{ ...legacy, previous: undefined }],
      }
    : bulk.parse(body);
  const m = await db.meeting.findFirstOrThrow({
    where: {
      id: data.meetingId,
      offeringId: expectedGroup,
      ...(actor.role === "TA"
        ? { section: { is: sectionScope(actor) } }
        : { offering: { doctorId: actor.id } }),
    },
  });
  return mutate(db, actor, m.offeringId, async (tx) => {
    const heldOn = new Date(data.heldOn);
    const meeting = await staffMeeting(tx, actor, m.offeringId, m.id, heldOn);
    const sessionKey = { meetingId: m.id, heldOn };
    const session = await tx.attendanceSession.findUnique({
      where: { meetingId_heldOn: sessionKey },
    });
    requireRule(
      session?.mode !== "SKIPPED",
      "Attendance is disabled for this date.",
    );
    if ("revision" in data && data.revision !== undefined)
      requireRule(
        data.revision === (session?.revision ?? 0),
        "Register changed. Refresh before saving.",
      );
    const ids = data.rows.map((r) => r.enrollmentId);
    if (
      (await tx.enrollment.count({
        where: {
          id: { in: ids },
          offeringId: m.offeringId,
          status: "ENROLLED",
          sectionId: meeting.sectionId ?? undefined,
        },
      })) !== ids.length
    )
      throw notFound();
    const existing = await tx.attendance.findMany({
      where: { meetingId: m.id, heldOn, enrollmentId: { in: ids } },
    });
    const saved = [];
    for (const { enrollmentId, mark, previous } of data.rows) {
      const old = existing.find((r) => r.enrollmentId === enrollmentId);
      if (old?.mark === mark) {
        saved.push(old);
        continue;
      }
      requireRule(
        previous === undefined || previous === (old?.mark ?? null),
        "Attendance changed in another tab. Refresh before correcting it.",
      );
      requireRule(!old || data.reason, "A correction requires a reason.");
      const values = { mark, markedBy: actor.id };
      const row = old
        ? await tx.attendance.update({ where: { id: old.id }, data: values })
        : await tx.attendance.create({
            data: { meetingId: m.id, enrollmentId, heldOn, ...values },
          });
      await tx.auditEvent.create({
        data: {
          action: old ? "correct_attendance" : "mark_attendance",
          entityType: "attendance",
          entityId: row.id,
          actorId: actor.id,
          oldValue: old?.mark ?? null,
          newValue: mark,
          reason: old ? data.reason : null,
        },
      });
      saved.push(row);
    }
    if (!session)
      await tx.attendanceSession.create({
        data: { ...sessionKey, mode: "MANUAL", staffId: actor.id },
      });
    else if (
      saved.some(
        (row) => !existing.some((e) => e.id === row.id && e.mark === row.mark),
      )
    )
      await tx.attendanceSession.update({
        where: { id: session.id },
        data: { revision: { increment: 1 } },
      });
    return legacy ? saved[0] : { count: saved.length };
  });
}
export async function attendance(
  tx: Transaction,
  actor: Principal,
  id: string,
) {
  const g = await group(tx, actor, id);
  const people = await tx.enrollment.findMany({
    where: { offeringId: id, ...memberScope(actor) },
    select: {
      id: true,
      status: true,
      sectionId: true,
      studentTerm: rosterStudent,
      section: { select: { sectionCode: true } },
    },
    orderBy: { studentTerm: { student: { studentNo: "asc" } } },
  });
  const meetings = await tx.meeting.findMany({
    where: {
      offeringId: id,
      ...(actor.role === "TA"
        ? { section: { is: sectionScope(actor) } }
        : actor.role === "STUDENT"
          ? {
              OR: [
                { sectionId: null },
                { sectionId: people[0]?.sectionId ?? null },
              ],
            }
          : {}),
    },
    select: {
      id: true,
      kind: true,
      weekday: true,
      room: true,
      startsAt: true,
      endsAt: true,
      sectionId: true,
      section: { select: { sectionCode: true } },
    },
    orderBy: [{ weekday: "asc" }, { startsAt: "asc" }],
  });
  const rows = await tx.attendance.findMany({
    where: {
      meetingId: { in: meetings.map((m) => m.id) },
      enrollmentId: { in: people.map((e) => e.id) },
    },
    select: {
      id: true,
      meetingId: true,
      heldOn: true,
      enrollmentId: true,
      mark: true,
    },
    orderBy: { heldOn: "desc" },
  });
  const now = new Date();
  const sessions = await tx.attendanceSession.findMany({
    where: { meetingId: { in: meetings.map((m) => m.id) } },
    include: {
      checks: {
        where: { enrollmentId: { in: people.map((p) => p.id) } },
        select: { enrollmentId: true, decision: true, checkedAt: true },
      },
    },
    orderBy: { heldOn: "desc" },
  });
  const skipped = new Set(
    sessions
      .filter((s) => s.mode === "SKIPPED")
      .map((s) => s.meetingId + s.heldOn.toISOString()),
  );
  const changes =
    actor.role === "STUDENT"
      ? []
      : await tx.auditEvent.findMany({
          where: {
            entityType: "attendance",
            action: "correct_attendance",
            entityId: { in: rows.map((r) => r.id) },
          },
          select: {
            id: true,
            entityId: true,
            oldValue: true,
            newValue: true,
            reason: true,
            createdAt: true,
            actor: { select: { nameEn: true } },
          },
          orderBy: { createdAt: "desc" },
        });
  const { startsOn, endsOn } = g.facultyTerm.term;
  return {
    today: nowCairo(now),
    campus: campusStatus,
    sessions: sessions.map((s) => ({
      id: s.id,
      meetingId: s.meetingId,
      heldOn: s.heldOn.toISOString().slice(0, 10),
      revision: s.revision,
      mode: s.mode,
      open:
        isOpen(s, now) &&
        g.state === "OPEN" &&
        !g.facultyTerm.archived &&
        !g.facultyTerm.term.archived,
      openedAt: s.openedAt,
      closesAt: s.closesAt,
      lateAt: s.lateAt,
      closedAt: s.closedAt,
      checks: s.mode === "SKIPPED" ? [] : s.checks,
    })),
    writable:
      g.state === "OPEN" &&
      !g.facultyTerm.archived &&
      !g.facultyTerm.term.archived,
    startsOn: startsOn.toISOString().slice(0, 10),
    endsOn: endsOn.toISOString().slice(0, 10),
    meetings: meetings.map(({ section, startsAt, endsAt, ...m }) => ({
      ...m,
      section: section?.sectionCode ?? null,
      startsAt: campusTime(startsAt),
      endsAt: campusTime(endsAt),
    })),
    members: people.map(({ studentTerm, section, ...p }) => ({
      ...p,
      section: section?.sectionCode ?? null,
      name: studentTerm.student.user.nameEn,
      studentNo: studentTerm.student.studentNo,
      program: studentTerm.student.currentProgram.name,
    })),
    rows: rows
      .filter((r) => !skipped.has(r.meetingId + r.heldOn.toISOString()))
      .map((r) => ({
        ...r,
        heldOn: r.heldOn.toISOString().slice(0, 10),
      })),
    changes: changes.map((c) => {
      const link = rows.find((r) => r.id === c.entityId);
      return {
        ...c,
        enrollmentId: link?.enrollmentId,
        heldOn: link?.heldOn.toISOString().slice(0, 10),
      };
    }),
  };
}
