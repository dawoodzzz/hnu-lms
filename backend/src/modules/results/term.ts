import { z } from "zod";
import type { Transaction } from "../../db.ts";
import { uuid } from "../../http.ts";
import { facultyScope, type Principal } from "../auth/access.ts";
import { requireRule as check } from "../teaching/common.ts";
import { summarize } from "../registration/policy.ts";
import { termKey } from "../admin/academic/packageFormat.ts";
import { planRules } from "./progress.ts";

export async function policy(tx: Transaction, actor: Principal, id: string) {
  return tx.facultyTerm.findFirstOrThrow({
    where: { id, facultyId: facultyScope(actor) },
    include: { term: true },
  });
}
export async function options(tx: Transaction, actor: Principal) {
  const doctor = actor.role === "DOCTOR";
  const list = await tx.facultyTerm.findMany({
    where: doctor
      ? {
          studentTerms: {
            some: {
              OR: [
                { advisorId: actor.id },
                { enrollments: { some: { offering: { doctorId: actor.id } } } },
              ],
            },
          },
        }
      : { facultyId: facultyScope(actor) },
    include: { term: true, faculty: { select: { name: true } } },
    orderBy: { term: { startsOn: "desc" } },
  });
  return list.map((p) => ({
    id: p.id,
    termId: p.termId,
    facultyId: p.facultyId,
    faculty: p.faculty.name,
    season: p.term.season,
    startYear: p.term.startYear,
    closed: !!p.closedAt,
    archived: p.archived || p.term.archived,
  }));
}
export async function readiness(
  tx: Transaction,
  ft: Awaited<ReturnType<typeof policy>>,
) {
  const filter = {
    OR: [
      { studentTerm: { facultyTermId: ft.id } },
      { offering: { facultyTermId: ft.id } },
    ],
  };
  const [open, requests, changes, pending, corrections, active, groups] =
    await Promise.all([
      tx.enrollment.count({ where: { ...filter, status: "ENROLLED" } }),
      tx.enrollment.count({
        where: { ...filter, status: { in: ["PENDING_REVIEW", "WAITLISTED"] } },
      }),
      tx.registrationChange.count({
        where: { enrollment: filter, status: "PENDING_REVIEW" },
      }),
      tx.enrollment.count({
        where: {
          AND: [
            filter,
            {
              status: "COMPLETED",
              OR: [
                { band: { gpaMode: "PENDING" } },
                { publishedAt: { gt: new Date() } },
              ],
            },
          ],
        },
      }),
      tx.resultRevision.count({
        where: { enrollment: filter, state: { in: ["SUBMITTED", "APPROVED"] } },
      }),
      tx.assessmentResult.count({
        where: {
          enrollment: filter,
          submittedAt: null,
          deadlineAt: { not: null },
        },
      }),
      tx.offering.count({ where: { facultyTermId: ft.id, state: "DRAFT" } }),
    ]);
  return [
    { name: "Missing final results", count: open },
    { name: "Registration requests and waitlists", count: requests },
    { name: "Pending drops or withdrawals", count: changes },
    { name: "Unresolved grades", count: pending },
    { name: "Results awaiting review or publication", count: corrections },
    { name: "Active quiz attempts", count: active },
    { name: "Unresolved draft groups", count: groups },
  ];
}
export async function report(tx: Transaction, actor: Principal, id: string) {
  const ft = await policy(tx, actor, id);
  const people = await tx.studentTerm.findMany({
    where: {
      facultyTermId: id,
      student: { currentProgram: { facultyId: ft.facultyId } },
    },
    include: {
      student: {
        select: {
          studentNo: true,
          user: { select: { nameEn: true } },
          currentProgramId: true,
          terms: {
            where: { term: { startsOn: { lte: ft.term.startsOn } } },
            select: {
              enrollments: {
                where: {
                  status: { in: ["COMPLETED", "WITHDRAWN"] },
                  publishedAt: { lte: new Date() },
                },
                include: { band: true },
              },
            },
          },
          priorAttempts: {
            where: { publishedAt: { lte: new Date() } },
            include: { band: true, batch: { select: { programId: true } } },
          },
        },
      },
      enrollments: {
        include: {
          course: { select: { code: true } },
          changes: { where: { status: "PENDING_REVIEW" } },
          attendance: { include: { meeting: { select: { kind: true } } } },
        },
      },
    },
  });
  const progress = people.map((p) => {
    const s = p.student;
    const prior = s.priorAttempts
      .filter(
        (a) =>
          a.batch.programId === s.currentProgramId &&
          termKey(a) <= termKey(ft.term),
      )
      .map((a) => ({
        ...a,
        status:
          a.band.code === "W" ? ("WITHDRAWN" as const) : ("COMPLETED" as const),
      }));
    const g = summarize([...s.terms, { enrollments: prior }]);
    return {
      id: p.studentId,
      name: s.user.nameEn,
      studentNo: s.studentNo,
      programId: s.currentProgramId,
      gpa: g.cgpa?.toFixed(2) ?? null,
      standing: p.standing,
      risk: g.unresolved
        ? "Pending grades"
        : p.standing === "PROBATION" || g.cgpa?.lt(ft.lowCutoff)
          ? "At risk"
          : null,
    };
  });
  const groups = await tx.offering.findMany({
    where: { facultyTermId: id },
    include: {
      course: { select: { code: true } },
      _count: {
        select: {
          enrollments: { where: { status: { in: ["ENROLLED", "COMPLETED"] } } },
        },
      },
    },
    orderBy: { course: { code: "asc" } },
  });
  const seats = groups.map((g) => ({
    course: g.course.code,
    group: g.code,
    used: g._count.enrollments,
    capacity: g.capacity,
    available: Math.max(0, g.capacity - g._count.enrollments),
  }));
  const requests = people.flatMap((p) =>
    p.enrollments.flatMap((e) =>
      [
        ...(["WAITLISTED", "PENDING_REVIEW"].includes(e.status)
          ? [e.status]
          : []),
        ...e.changes.map((c) => c.kind),
      ].map((kind) => ({
        student: p.student.studentNo,
        course: e.course.code,
        kind,
      })),
    ),
  );
  const skipped = new Set(
    (
      await tx.attendanceSession.findMany({
        where: {
          mode: "SKIPPED",
          meeting: { offering: { facultyTermId: id } },
        },
        select: { meetingId: true, heldOn: true },
      })
    ).map((s) => s.meetingId + s.heldOn.toISOString()),
  );
  const attendance = people.flatMap((p) =>
    p.enrollments.flatMap((e) =>
      e.attendance
        .filter((a) => !skipped.has(a.meetingId + a.heldOn.toISOString()))
        .map((a) => ({
          student: p.student.studentNo,
          course: e.course.code,
          date: a.heldOn.toISOString().slice(0, 10),
          meeting: a.meeting.kind,
          mark: a.mark,
        })),
    ),
  );
  const programs = await tx.program.findMany({
    where: { facultyId: ft.facultyId },
    select: {
      id: true,
      name: true,
      graduationRules: true,
      electiveCredits: true,
      graduationCredits: true,
    },
  });
  const events = await tx.auditEvent.findMany({
    where: {
      OR: [
        {
          entityType: "course_result",
          entityId: {
            in: people.flatMap((p) => p.enrollments.map((e) => e.id)),
          },
        },
        {
          entityType: "attendance",
          entityId: {
            in: people.flatMap((p) =>
              p.enrollments.flatMap((e) => e.attendance.map((a) => a.id)),
            ),
          },
        },
        { entityType: "faculty_term", entityId: id },
        {
          entityType: "program",
          entityId: { in: programs.map((p) => p.id) },
          action: "graduation_rules",
        },
        {
          entityType: "grading_plan",
          entityId: { in: groups.map((g) => g.id) },
        },
      ],
    },
    orderBy: { createdAt: "desc" },
    select: {
      createdAt: true,
      action: true,
      entityType: true,
      actor: { select: { nameEn: true } },
    },
  });
  const audit = events.map((e) => ({
    at: e.createdAt,
    action: e.action,
    entity: e.entityType,
    actor: e.actor?.nameEn ?? "System",
  }));
  const next = await tx.facultyTerm.findMany({
    where: {
      facultyId: ft.facultyId,
      archived: false,
      term: { archived: false, startsOn: { gt: ft.term.endsOn } },
    },
    include: { term: true },
    orderBy: { term: { startsOn: "asc" } },
  });
  return {
    closedAt: ft.closedAt,
    checks: await readiness(tx, ft),
    progress,
    seats,
    requests,
    attendance,
    audit,
    programs: programs.map((p) => ({
      id: p.id,
      name: p.name,
      elective: +p.electiveCredits,
      target: +p.graduationCredits,
      rules: planRules(p.graduationRules),
    })),
    next: next.map((p) => ({
      id: p.id,
      season: p.term.season,
      startYear: p.term.startYear,
    })),
  };
}
const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("CLOSE"),
    id: uuid,
    reason: z.string().trim().min(3).max(600),
  }),
  z.strictObject({
    action: z.literal("PLACE"),
    id: uuid,
    nextId: uuid,
    studentIds: z.array(uuid).min(1).max(250),
  }),
]);
export async function closeOrPlace(
  tx: Transaction,
  actor: Principal,
  body: unknown,
) {
  const input = command.parse(body);
  const ft = await policy(tx, actor, input.id);
  if (input.action === "CLOSE") {
    check(
      !ft.closedAt && !ft.archived && !ft.term.archived,
      "This term has already been locked or archived.",
    );
    const failed = (await readiness(tx, ft)).filter((x) => x.count);
    check(
      !failed.length,
      "Resolve these items first: " + failed.map((c) => c.name).join(", "),
    );
    await tx.offering.updateMany({
      where: { facultyTermId: ft.id, state: "OPEN" },
      data: { state: "CLOSED" },
    });
    await tx.facultyTerm.update({
      where: { id: ft.id },
      data: { archived: true, closedAt: new Date(), closedBy: actor.id },
    });
    await tx.auditEvent.create({
      data: {
        entityType: "faculty_term",
        entityId: ft.id,
        actorId: actor.id,
        action: "close_results",
        reason: input.reason,
      },
    });
    return { id: ft.id };
  }
  const next = await policy(tx, actor, input.nextId);
  check(
    ft.closedAt &&
      next.facultyId === ft.facultyId &&
      !next.archived &&
      !next.term.archived &&
      next.term.startsOn > ft.term.endsOn,
    "Choose a later open term in the same faculty.",
  );
  const source = await tx.studentTerm.findMany({
    where: {
      facultyTermId: ft.id,
      studentId: { in: input.studentIds },
      student: {
        currentProgram: { facultyId: ft.facultyId, active: true },
        status: "ACTIVE",
        user: { state: "ACTIVE" },
      },
    },
    include: {
      advisor: { select: { state: true, role: true, facultyId: true } },
      student: {
        include: {
          currentProgram: {
            include: { levels: { orderBy: { minCredits: "desc" } } },
          },
          terms: {
            include: {
              term: true,
              enrollments: {
                where: {
                  status: { in: ["COMPLETED", "WITHDRAWN"] },
                  publishedAt: { lte: new Date() },
                },
                include: { band: true },
              },
            },
          },
          priorAttempts: {
            where: { publishedAt: { lte: new Date() } },
            include: { band: true, batch: { select: { programId: true } } },
          },
        },
      },
    },
  });
  check(
    source.length === input.studentIds.length,
    "Select active students from the closed term only.",
  );
  for (const prev of source) {
    const s = prev.student;
    check(
      !s.terms.some((t) => t.termId === next.termId),
      "Existing placements cannot be overwritten.",
    );
    const prior = s.priorAttempts
      .filter(
        (a) =>
          a.batch.programId === s.currentProgramId &&
          termKey(a) < termKey(next.term),
      )
      .map((a) => ({
        ...a,
        status:
          a.band.code === "W" ? ("WITHDRAWN" as const) : ("COMPLETED" as const),
      }));
    const all = [
      ...s.terms.filter((t) => t.term.startsOn < next.term.startsOn),
      { enrollments: prior },
    ];
    const g = summarize(all);
    check(!g.unresolved, "Resolve earlier grades before placement.");
    const earned = new Map<string, number>();
    for (const t of all)
      for (const e of t.enrollments)
        if (e.band?.passes && !earned.has(e.courseId))
          earned.set(e.courseId, +e.credits);
    const credits = [...earned.values()].reduce((a, b) => a + b, 0);
    const level = s.currentProgram.levels.find((l) => +l.minCredits <= credits);
    check(level, "Define an entry level in this program first.");
    const advisor = prev.advisor;
    const placed = await tx.studentTerm.create({
      data: {
        studentId: s.id,
        termId: next.termId,
        facultyTermId: next.id,
        levelId: level.id,
        groupCode: prev.groupCode,
        sectionCode: prev.sectionCode,
        advisorId:
          advisor?.state === "ACTIVE" &&
          advisor.role === "DOCTOR" &&
          advisor.facultyId === ft.facultyId
            ? prev.advisorId
            : null,
        standing: g.cgpa?.lt(next.lowCutoff) ? "PROBATION" : "GOOD",
      },
    });
    await tx.auditEvent.create({
      data: {
        actorId: actor.id,
        entityType: "student_term",
        entityId: placed.id,
        action: "place_next_term",
      },
    });
  }
  await tx.auditEvent.create({
    data: {
      actorId: actor.id,
      entityType: "faculty_term",
      entityId: ft.id,
      action: "place_students",
      newValue: String(source.length),
    },
  });
  return { id: next.id, count: source.length };
}
