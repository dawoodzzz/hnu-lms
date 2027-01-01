import { z } from "zod";
import type { Database, Transaction } from "../../db.ts";
import { audit } from "../../db.ts";
import { uuid, notFound } from "../../http.ts";
import type { Principal } from "../auth/access.ts";
import { student, audience, targetSection, requireRule } from "./common.ts";
const text = z.string().trim().min(1).max(4000);
const operation = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("OPEN"),
    sectionId: uuid.nullish(),
    title: z.string().trim().min(1).max(160),
    body: text,
  }),
  z.strictObject({ action: z.literal("REPLY"), parentId: uuid, body: text }),
  z.strictObject({
    action: z.enum(["LOCK", "UNLOCK", "HIDE"]),
    postId: uuid,
    reason: z.string().trim().min(3).max(500).optional(),
  }),
]);
export async function discussion(
  tx: Transaction,
  actor: Principal,
  offeringId: string,
  body: unknown,
) {
  const data = operation.parse(body);
  if (actor.role === "STUDENT") await student(tx, actor, offeringId);
  const doctor = actor.role === "DOCTOR" || actor.role === "TA";
  const authorId = actor.id,
    publishedAt = new Date();
  if (data.action === "OPEN" || data.action === "REPLY") {
    if (data.action === "OPEN" && !doctor) throw notFound();
    let sectionId =
      data.action === "OPEN"
        ? await targetSection(tx, actor, offeringId, data.sectionId)
        : null;
    if (data.action === "REPLY") {
      const parent = await tx.coursePost.findFirstOrThrow({
        where: {
          id: data.parentId,
          ...audience(actor),
          offeringId,
          kind: "DISCUSSION",
          publishedAt: { lte: publishedAt },
          hidden: false,
        },
      });
      sectionId = parent.sectionId;
      requireRule(!parent.locked, "This discussion has closed.");
    }
    const post = await tx.coursePost.create({
      data: {
        offeringId,
        authorId,
        publishedAt,
        sectionId,
        body: data.body,
        ...(data.action === "OPEN"
          ? { kind: "DISCUSSION", title: data.title }
          : { kind: "REPLY", parentId: data.parentId }),
      },
      select: { id: true },
    });
    await audit(
      tx,
      actor.id,
      "discussion_" + data.action.toLowerCase(),
      post.id,
      "course_post",
    );
    return post;
  }
  if (!doctor) throw notFound();
  const row = await tx.coursePost.findFirstOrThrow({
    where: {
      id: data.postId,
      ...audience(actor),
      ...(actor.role === "TA" ? { sectionId: { not: null } } : {}),
      offeringId,
      kind: {
        in: data.action === "HIDE" ? ["DISCUSSION", "REPLY"] : ["DISCUSSION"],
      },
      hidden: false,
    },
  });
  if (data.action === "HIDE") {
    requireRule(data.reason, "Explain why the post is being hidden.");
    await tx.coursePost.updateMany({
      where: { offeringId, OR: [{ id: row.id }, { parentId: row.id }] },
      data: { hidden: true },
    });
  } else
    await tx.coursePost.update({
      where: { id: row.id },
      data: { locked: data.action === "LOCK" },
    });
  await audit(
    tx,
    actor.id,
    "discussion_" + data.action.toLowerCase(),
    row.id,
    "course_post",
    data.reason,
  );
  return { id: row.id };
}
export async function alerts(db: Database, actor: Principal, termId: string) {
  const now = new Date();
  const members = await db.enrollment.findMany({
    where: {
      studentTerm: { student: { userId: actor.id }, termId },
      status: { in: ["ENROLLED", "COMPLETED"] },
    },
    select: {
      id: true,
      status: true,
      finalRevisions: {
        where: { state: "PUBLISHED", publishedAt: { lte: now } },
        select: { id: true, publishedAt: true, previous: true },
      },
      teachingReads: { select: { eventKey: true } },
      course: { select: { code: true } },
      offering: {
        select: {
          id: true,
          code: true,
          gradingRevision: true,
          assessments: {
            where: { publishedAt: { lte: now }, ...audience(actor) },
            select: {
              id: true,
              title: true,
              dueAt: true,
              closesAt: true,
              publishedAt: true,
            },
          },
        },
      },
      results: {
        select: {
          assessmentId: true,
          submittedAt: true,
          releasedAt: true,
          deadlineAt: true,
        },
      },
    },
  });
  const updates = members.flatMap((e) =>
    e.offering.assessments.flatMap((a) => {
      const row = e.results.find((r) => r.assessmentId === a.id);
      function event(kind: string, at: Date, revision: number) {
        const prefix = kind + "-" + a.id + "-";
        const key = prefix + revision;
        const previousKey = prefix + e.offering.gradingRevision;
        return {
          key,
          kind,
          title: a.title,
          course: e.course.code,
          group: e.offering.code,
          offeringId: e.offering.id,
          taskId: a.id,
          enrollmentId: e.id,
          at,
          read: e.teachingReads.some(
            (r) =>
              r.eventKey === key ||
              (kind !== "RESULT" && r.eventKey === previousKey),
          ),
        };
      }
      if (row?.releasedAt && row.releasedAt <= now)
        return [event("RESULT", row.releasedAt, +row.releasedAt)];
      if (
        e.status !== "ENROLLED" ||
        row?.submittedAt ||
        !a.dueAt ||
        !a.closesAt ||
        a.closesAt <= now
      )
        return [];
      const deadline =
        row?.deadlineAt ?? (a.dueAt > now ? a.dueAt : a.closesAt);
      if (deadline <= now) return [];
      return [
        event(
          row?.deadlineAt
            ? "IN_PROGRESS"
            : a.dueAt <= now
              ? "LATE"
              : +deadline - +now <= 48 * 3600000
                ? "DUE_SOON"
                : "SCHEDULED",
          deadline,
          // Saving a separate draft must not generate a new assignment alert.
          +a.publishedAt!,
        ),
      ];
    }),
  );
  for (const e of members)
    for (const rev of e.finalRevisions) {
      const key = "FINAL-" + rev.id;
      updates.push({
        key,
        kind: rev.previous ? "CORRECTION" : "FINAL",
        title: rev.previous
          ? "Course grade corrected"
          : "Course grade published",
        course: e.course.code,
        group: e.offering.code,
        offeringId: e.offering.id,
        taskId: "",
        enrollmentId: e.id,
        at: rev.publishedAt!,
        read: e.teachingReads.some((r) => r.eventKey === key),
      });
    }
  return updates.sort(
    (a, b) => Number(a.read) - Number(b.read) || +a.at - +b.at,
  );
}
export async function readAlert(db: Database, actor: Principal, body: unknown) {
  const { termId, key } = z
    .strictObject({ termId: uuid, key: z.string().max(110) })
    .parse(body);
  const event = (await alerts(db, actor, termId)).find((n) => n.key === key);
  if (!event) throw notFound();
  const ids = { enrollmentId: event.enrollmentId, eventKey: key };
  await db.teachingRead.upsert({
    where: { enrollmentId_eventKey: ids },
    create: ids,
    update: {},
  });
  return { read: true };
}
