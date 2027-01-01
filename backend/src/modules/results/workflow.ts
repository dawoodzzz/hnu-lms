import { z } from "zod";
import { Prisma } from "../../generated/prisma/client.ts";
import type { Transaction } from "../../db.ts";
import { uuid, forbidden, notFound } from "../../http.ts";
import { facultyScope, type Principal } from "../auth/access.ts";
import { requireRule as check } from "../teaching/common.ts";

export function resultScope(actor: Principal): Prisma.EnrollmentWhereInput {
  if (actor.role === "DOCTOR") return { offering: { doctorId: actor.id } };
  if (actor.role === "SUPER_ADMIN") return {};
  if (actor.role !== "FACULTY_ADMIN") throw forbidden();
  const facultyId = facultyScope(actor);
  return {
    studentTerm: {
      facultyTerm: { facultyId },
      student: { currentProgram: { facultyId } },
    },
  };
}
const include = {
  course: { select: { code: true, titleEn: true } },
  band: true,
  studentTerm: {
    select: {
      student: {
        select: { studentNo: true, user: { select: { nameEn: true } } },
      },
      facultyTerm: { include: { term: true } },
    },
  },
  offering: {
    select: {
      state: true,
      code: true,
      facultyTerm: { select: { archived: true } },
      assessments: {
        where: { publishedAt: { not: null } },
        orderBy: { id: "asc" },
        select: { id: true, title: true, maxScore: true, sectionId: true },
      },
    },
  },
  results: {
    select: {
      assessmentId: true,
      score: true,
      releasedAt: true,
      deadlineAt: true,
      submittedAt: true,
      revision: true,
    },
  },
  finalRevisions: {
    orderBy: { version: "desc" },
    include: {
      band: true,
      author: { select: { nameEn: true } },
      reviewer: { select: { nameEn: true } },
      publisher: { select: { nameEn: true } },
    },
  },
  changes: { where: { status: "PENDING_REVIEW" }, select: { id: true } },
} satisfies Prisma.EnrollmentInclude;
type Row = Prisma.EnrollmentGetPayload<{ include: typeof include }>;
const D = Prisma.Decimal;
function activityMarks(e: Row) {
  return e.offering.assessments
    .filter((a) => !a.sectionId || a.sectionId === e.sectionId)
    .map((a) => {
      const r = e.results.find((v) => v.assessmentId === a.id);
      return {
        id: a.id,
        title: a.title,
        maximum: a.maxScore.toString(),
        score: r?.score?.toString() ?? null,
        released: !!r?.releasedAt,
        revision: r?.revision ?? 0,
      };
    });
}
const label = (band: string, percentage: Prisma.Decimal | null) =>
  band + (percentage === null ? "" : " · " + percentage.toFixed(2) + " / 100");
const statuses = ["ENROLLED", "COMPLETED"] as const;
function present(e: Row) {
  const ft = e.studentTerm.facultyTerm,
    parts = activityMarks(e);
  const latest = e.finalRevisions[0];
  const open = latest && ["SUBMITTED", "APPROVED"].includes(latest.state);
  return {
    id: e.id,
    groupId: e.offeringId,
    group: e.offering.code,
    code: e.course.code,
    course: e.course.titleEn,
    student: e.studentTerm.student.user.nameEn,
    studentNo: e.studentTerm.student.studentNo,
    scale: ft.scaleVersion,
    final: e.band ? label(e.band.code, e.percentage) : null,
    closed: !!(
      ft.archived ||
      ft.term.archived ||
      e.offering.facultyTerm.archived
    ),
    state: open
      ? latest.state
      : latest?.state === "RETURNED"
        ? "RETURNED"
        : e.publishedAt
          ? "PUBLISHED"
          : "DRAFT",
    version: latest?.version ?? 0,
    parts,
    history: e.finalRevisions.map((r) => ({
      id: r.id,
      state: r.state,
      version: r.version,
      source: r.source,
      previous: r.previous,
      grade: label(r.band.code, r.percentage),
      reason: r.reason,
      decision: r.decision,
      submittedBy: r.author.nameEn,
      createdAt: r.createdAt,
      reviewer: r.reviewer?.nameEn,
      reviewedAt: r.reviewedAt,
      publisher: r.publisher?.nameEn,
      publishedAt: r.publishedAt,
    })),
  };
}
export async function roster(
  tx: Transaction,
  actor: Principal,
  termId: string,
  facultyId?: string,
) {
  const rows = await tx.enrollment.findMany({
    where: {
      AND: [
        resultScope(actor),
        {
          studentTerm: { termId, facultyTerm: { facultyId } },
          status: { in: [...statuses] },
        },
      ],
    },
    include,
    orderBy: [
      { course: { code: "asc" } },
      { studentTerm: { student: { studentNo: "asc" } } },
    ],
  });
  return rows.map(present);
}
const reason = z.string().trim().min(3).max(600);
const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("SUBMIT"),
    enrollmentId: uuid,
    version: z.number().int().min(0),
    source: z.enum(["MANUAL", "SPECIAL"]),
    percentage: z.number().min(0).max(100).multipleOf(0.01).optional(),
    special: z.enum(["IC", "DE", "CO", "Abs"]).optional(),
    reason: reason.optional(),
  }),
  z.strictObject({
    action: z.enum(["APPROVE", "RETURN", "PUBLISH"]),
    enrollmentId: uuid,
    revisionId: uuid,
    reason: reason.optional(),
  }),
]);
export async function decide(tx: Transaction, actor: Principal, body: unknown) {
  const v = input.parse(body);
  if ((actor.role === "DOCTOR") !== (v.action === "SUBMIT")) throw forbidden();
  const e = await tx.enrollment.findFirst({
    where: {
      ...resultScope(actor),
      id: v.enrollmentId,
      status: { in: [...statuses] },
    },
    include,
  });
  if (!e) throw notFound();
  const ft = e.studentTerm.facultyTerm;
  check(
    !ft.archived && !ft.term.archived && !e.offering.facultyTerm.archived,
    "This term is locked.",
  );
  const current = e.finalRevisions[0],
    parts = activityMarks(e);
  const previous = e.band ? label(e.band.code, e.percentage) : null;
  let value: string;
  if (v.action !== "RETURN") {
    check(!e.changes.length, "Resolve registration changes first.");
    check(
      !e.results.some((r) => r.deadlineAt && !r.submittedAt),
      "Wait for the current quiz to finish.",
    );
  }
  if (v.action === "SUBMIT") {
    check(
      (current?.version ?? 0) === v.version &&
        (!current || !["SUBMITTED", "APPROVED"].includes(current.state)),
      "A newer version exists or is under review.",
    );
    check(!previous || v.reason, "Explain the correction before submitting.");
    check(v.source !== "SPECIAL" || v.reason, "Explain the special result.");
    check(
      (v.source === "MANUAL") === (v.percentage !== undefined) &&
        (v.source === "SPECIAL") === (v.special !== undefined),
      "Choose one result source.",
    );
    const percentage = v.source === "MANUAL" ? new D(v.percentage!) : null;
    const band = await tx.gradeBand.findFirst({
      where: {
        facultyId: ft.facultyId,
        version: ft.scaleVersion,
        ...(percentage !== null
          ? { minPct: { lte: percentage } }
          : { code: v.special, minPct: null }),
      },
      orderBy: { minPct: "desc" },
    });
    check(band, "No band in the selected scale matches this result.");
    value = label(band.code, percentage);
    check(previous !== value, "Choose a different result for this correction.");
    await tx.resultRevision.create({
      data: {
        enrollmentId: e.id,
        version: v.version + 1,
        source: v.source,
        percentage,
        bandId: band.id,
        submittedBy: actor.id,
        reason: v.reason,
        previous,
        snapshot: parts,
      },
    });
  } else {
    check(
      current &&
        current.id === v.revisionId &&
        ["SUBMITTED", "APPROVED"].includes(current.state),
      "This revision is no longer awaiting a decision.",
    );
    if (current.submittedBy === actor.id) throw forbidden();
    value = label(current.band.code, current.percentage);
    if (v.action !== "RETURN") {
      check(
        (current.previous?.replace(/%$/, " / 100") ?? null) === previous,
        "The published result changed. Return this revision.",
      );
      check(
        current.source !== "WEIGHTED",
        "Return this legacy proposal for manual entry.",
      );
    }
    const now = new Date();
    if (v.action === "PUBLISH") {
      check(
        current.state === "APPROVED",
        "Approval is required before publication.",
      );
      await tx.resultRevision.update({
        where: { id: current.id },
        data: { state: "PUBLISHED", publishedAt: now, publishedBy: actor.id },
      });
      await tx.enrollment.update({
        where: { id: e.id },
        data: {
          status: "COMPLETED",
          bandId: current.bandId,
          percentage: current.percentage,
          publishedBy: actor.id,
          publishedAt: now,
        },
      });
    } else {
      check(
        v.action === "RETURN" ? !!v.reason : current.state === "SUBMITTED",
        "Provide a return reason or select a submitted revision.",
      );
      await tx.resultRevision.update({
        where: { id: current.id },
        data: {
          state: v.action === "RETURN" ? "RETURNED" : "APPROVED",
          reviewedAt: now,
          reviewedBy: actor.id,
          decision: v.reason,
        },
      });
    }
  }
  await tx.auditEvent.create({
    data: {
      actorId: actor.id,
      entityType: "course_result",
      entityId: e.id,
      action: "result_" + v.action.toLowerCase(),
      oldValue: previous,
      newValue: value,
      reason: v.reason,
    },
  });
  return { id: e.id };
}
