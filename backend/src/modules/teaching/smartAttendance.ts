import { createHmac, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { z } from "zod";
import { config } from "../../config.ts";
import type { Database, Transaction } from "../../db.ts";
import { uuid, notFound, ApiError } from "../../http.ts";
import type { AttendanceSession } from "../../generated/prisma/client.ts";
import { sectionScope, type Principal } from "../auth/access.ts";
import { group, mutate, nowCairo, requireRule, student } from "./common.ts";
import { campusStatus, locate, locationSchema } from "./campus.ts";

const base = {
  meetingId: uuid,
  heldOn: z.iso.date(),
  revision: z.number().int().nonnegative(),
};
const command = z.discriminatedUnion("action", [
  z.strictObject({
    ...base,
    action: z.literal("SMART"),
    minutes: z.number().int().min(1).max(120),
    lateAfter: z.number().int().positive().max(119).nullable(),
  }),
  z.strictObject({
    ...base,
    action: z.literal("SKIPPED"),
    confirm: z.boolean(),
  }),
  z.strictObject({ ...base, action: z.literal("MANUAL") }),
  z.strictObject({ ...base, action: z.literal("END") }),
]);
export function isOpen(s: AttendanceSession, now: Date) {
  return (
    s.mode === "SMART" &&
    !s.closedAt &&
    !!s.openedAt &&
    s.openedAt <= now &&
    !!s.closesAt &&
    s.closesAt > now &&
    nowCairo(now) === s.heldOn.toISOString().slice(0, 10) &&
    campusStatus !== "DISABLED"
  );
}
export async function staffMeeting(
  tx: Transaction,
  actor: Principal,
  offeringId: string,
  id: string,
  heldOn: Date,
) {
  const meeting = await tx.meeting.findFirstOrThrow({
    where: {
      id,
      offeringId,
      ...(actor.role === "TA"
        ? { section: { is: sectionScope(actor) } }
        : { offering: { doctorId: actor.id } }),
    },
    include: {
      offering: { include: { facultyTerm: { include: { term: true } } } },
    },
  });
  const term = meeting.offering.facultyTerm.term;
  if (
    heldOn < term.startsOn ||
    heldOn > term.endsOn ||
    heldOn.toISOString().slice(0, 10) > nowCairo() ||
    (heldOn.getUTCDay() || 7) !== meeting.weekday
  )
    throw new ApiError(
      400,
      "Choose the correct weekday inside the term, up to today in Cairo.",
    );
  return meeting;
}
export async function changeSession(
  db: Database,
  actor: Principal,
  groupId: string,
  body: unknown,
) {
  const input = command.parse(body);
  return mutate(db, actor, groupId, async (tx) => {
    const key = { meetingId: input.meetingId, heldOn: new Date(input.heldOn) };
    await staffMeeting(tx, actor, groupId, key.meetingId, key.heldOn);
    const where = { meetingId_heldOn: key };
    const old = await tx.attendanceSession.findUnique({ where });
    requireRule(
      (old?.revision ?? 0) === input.revision,
      "Register changed. Refresh before changing attendance.",
    );
    const now = new Date();
    const mode = input.action === "END" ? "SMART" : input.action;
    let openedAt: Date | null = null,
      lateAt: Date | null = null,
      closesAt: Date | null = null,
      closedAt: Date | null = null;
    if (input.action === "END") {
      requireRule(
        old?.mode === "SMART" && !old.closedAt,
        "This session is already closed.",
      );
      ({ openedAt, lateAt, closesAt } = old);
      closedAt = now;
    } else if (input.action === "SMART") {
      requireRule(
        campusStatus !== "DISABLED",
        "Campus verification is unavailable. Use Manual.",
      );
      requireRule(
        input.heldOn === nowCairo(now),
        "Smart check-in is available only on today's scheduled class date.",
      );
      requireRule(!old || !isOpen(old, now), "End the open session first.");
      requireRule(
        !input.lateAfter || input.lateAfter < input.minutes,
        "Late arrivals must start before the window ends.",
      );
      openedAt = now;
      closesAt = new Date(now.getTime() + input.minutes * 60000);
      lateAt = input.lateAfter
        ? new Date(now.getTime() + input.lateAfter * 60000)
        : null;
      requireRule(
        nowCairo(new Date(closesAt.getTime() - 1)) === input.heldOn,
        "Choose a shorter window ending before midnight.",
      );
    } else if (input.action === "SKIPPED" && !input.confirm) {
      requireRule(
        !(await tx.attendance.count({ where: key })),
        "Confirm excluding this populated register. Existing marks will be preserved.",
      );
    }
    const fields = {
      mode,
      staffId: actor.id,
      openedAt,
      lateAt,
      closesAt,
      closedAt,
    };
    const saved = await tx.attendanceSession.upsert({
      where,
      create: { ...key, ...fields },
      update: { ...fields, revision: { increment: 1 } },
    });
    await tx.auditEvent.create({
      data: {
        actorId: actor.id,
        entityType: "attendance_session",
        entityId: saved.id,
        action: "attendance_" + input.action.toLowerCase(),
        oldValue: old?.mode ?? null,
        newValue: mode,
        reason: input.heldOn,
      },
    });
    return { id: saved.id, revision: saved.revision, mode };
  });
}

const interval = 15000;
function challenge(s: AttendanceSession, slot: number) {
  const proof = createHmac("sha256", config.AUTH_SECRET)
    .update(["attendance-v1", s.id, s.openedAt!.getTime(), slot].join("/"))
    .digest("base64url");
  return "HNU1." + slot + "." + proof;
}
export async function displayCode(
  db: Database,
  actor: Principal,
  groupId: string,
  body: unknown,
) {
  const { sessionId } = z.strictObject({ sessionId: uuid }).parse(body);
  await group(db, actor, groupId, true);
  const s = await db.attendanceSession.findFirstOrThrow({
    where: {
      id: sessionId,
      meeting: {
        offeringId: groupId,
        ...(actor.role === "TA"
          ? { section: { is: sectionScope(actor) } }
          : { offering: { doctorId: actor.id } }),
      },
    },
  });
  const now = new Date();
  requireRule(isOpen(s, now), "Check-in closed. Refresh the register.");
  const slot = Math.floor((now.getTime() - s.openedAt!.getTime()) / interval);
  const expiresAt = Math.min(
    s.openedAt!.getTime() + (slot + 1) * interval,
    s.closesAt!.getTime(),
  );
  const token = challenge(s, slot);
  const image = await QRCode.toDataURL(token, {
    width: 640,
    margin: 4,
    errorCorrectionLevel: "M",
  });
  return {
    image,
    token,
    expiresAt,
    serverTime: Date.now(),
    endsAt: s.closesAt!.getTime(),
    lateAt: s.lateAt?.getTime() ?? null,
  };
}

const scan = z.union([
  z.strictObject({
    sessionId: uuid,
    token: z.string().min(1).max(120),
    position: locationSchema,
  }),
  z.strictObject({
    sessionId: uuid,
    token: z.string().min(1).max(120),
    unavailable: z.literal("NO_LOCATION"),
  }),
  z.strictObject({ sessionId: uuid, unavailable: z.literal("NO_CAMERA") }),
]);
export async function checkIn(
  db: Database,
  actor: Principal,
  groupId: string,
  body: unknown,
) {
  const input = scan.parse(body);
  const received = new Date();
  return mutate(db, actor, groupId, async (tx) => {
    const enrollment = await student(tx, actor, groupId);
    const s = await tx.attendanceSession.findFirstOrThrow({
      where: {
        id: input.sessionId,
        meeting: {
          offeringId: groupId,
          OR: [{ sectionId: null }, { sectionId: enrollment.sectionId }],
        },
      },
    });
    const key = {
      meetingId: s.meetingId,
      heldOn: s.heldOn,
      enrollmentId: enrollment.id,
    };
    const existing = await tx.attendance.findUnique({
      where: { meetingId_heldOn_enrollmentId: key },
    });
    if (existing && s.mode !== "SKIPPED")
      return {
        mark: existing.mark,
        decision: "RECORDED",
        at: existing.createdAt,
      };
    requireRule(
      isOpen(s, received),
      "This check-in window has closed. Ask your instructor.",
    );
    if ("token" in input) {
      const slot = Math.floor(
        (received.getTime() - s.openedAt!.getTime()) / interval,
      );
      const expected = Buffer.from(challenge(s, slot)),
        provided = Buffer.from(input.token);
      requireRule(
        provided.length === expected.length &&
          timingSafeEqual(provided, expected),
        "QR expired or belongs to another class. Scan the current code.",
      );
    }
    const decision =
      "position" in input
        ? locate(input.position, received.getTime())
        : input.unavailable;
    const pair = { sessionId: s.id, enrollmentId: enrollment.id };
    await tx.attendanceCheck.upsert({
      where: { sessionId_enrollmentId: pair },
      create: { ...pair, decision, checkedAt: received },
      update: { decision, checkedAt: received },
    });
    if (decision !== "VERIFIED") return { mark: null, decision, at: received };
    const mark = s.lateAt && received >= s.lateAt ? "LATE" : "PRESENT";
    const row = await tx.attendance.create({
      data: { ...key, mark, markedBy: s.staffId, createdAt: received },
    });
    await tx.auditEvent.create({
      data: {
        actorId: actor.id,
        entityType: "attendance",
        entityId: row.id,
        action: "smart_check_in",
        newValue: mark,
      },
    });
    return { mark, decision, at: row.createdAt };
  });
}
