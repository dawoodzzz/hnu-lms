import { Prisma } from "../../generated/prisma/client.ts";
import type { Database, Transaction } from "../../db.ts";
import type { RegistrationPreview, Term } from "../../contracts/api.ts";
import { notFound } from "../../http.ts";
import {
  academicHistory,
  changeKind,
  closesAt,
  chooseSection,
  conflicts,
  registrationWindow,
} from "./policy.ts";

const messages = {
  HISTORY_INCOMPLETE: [
    "A verified academic history is required before registration.",
    "يلزم اعتماد السجل الأكاديمي السابق قبل التسجيل.",
  ],
  OUTSIDE_COHORT_PLAN: [
    "This course is outside the approved plan for your cohort.",
    "المقرر خارج الخطة المعتمدة لدفعتك.",
  ],
  STUDENT_INACTIVE: ["The student is not active.", "القيد الطلابي غير نشط."],
  PROGRAM_INACTIVE: [
    "The home program is not active for this student.",
    "البرنامج غير متاح للطالب في هذا الفصل.",
  ],
  WINDOW_CLOSED: ["Registration is closed.", "التسجيل مغلق."],
  LATE_REVIEW_REQUIRED: [
    "Late registration requires review.",
    "التسجيل المتأخر يحتاج إلى مراجعة.",
  ],
  CREDIT_LIMIT_UNKNOWN: [
    "The credit limit cannot be determined.",
    "لا تتوفر بيانات كافية لتحديد الحد الأقصى للساعات.",
  ],
  CREDIT_LIMIT_EXCEEDED: [
    "This course exceeds the credit limit.",
    "إضافة المقرر تتجاوز الحد الأقصى للساعات.",
  ],
  ALREADY_ENROLLED: ["Already enrolled in this course.", "المقرر مسجل بالفعل."],
  ALREADY_WAITLISTED: [
    "Already on the waiting list.",
    "الطالب على قائمة الانتظار بالفعل.",
  ],
  PENDING_REVIEW: ["A request is under review.", "يوجد طلب قيد المراجعة."],
  ATTEMPT_EXISTS: [
    "A counted attempt exists this term.",
    "توجد محاولة محسوبة لهذا المقرر في نفس الفصل.",
  ],
  MISSING_PREREQUISITE: [
    "Pass all prerequisites first.",
    "يجب اجتياز جميع المتطلبات السابقة أولًا.",
  ],
  IMPROVEMENT_DISABLED: [
    "Repeating a passed course is disabled.",
    "تحسين المقرر بعد النجاح غير متاح في هذا الفصل.",
  ],
  QUEUE_PRIORITY: [
    "Waiting students have priority for this seat.",
    "الأولوية لقائمة الانتظار.",
  ],
  OFFERING_FULL: [
    "No seats left in this offering.",
    "اكتمل عدد المقاعد المتاحة للطرح.",
  ],
  NO_MATCHING_SECTION: [
    "No section matches your assigned group and section.",
    "لا يوجد سكشن مطابق لتوزيع الطالب.",
  ],
  SECTION_FULL: [
    "No seats left in compatible sections.",
    "لا توجد مقاعد شاغرة في السكاشن المناسبة.",
  ],
  TIMETABLE_CONFLICT: ["Meeting times overlap.", "يوجد تعارض في المواعيد."],
  SCHEDULE_MISSING: ["Meeting times are missing.", "لم تكتمل مواعيد الدراسة."],
} as const;
type Reason = keyof typeof messages;
function describe(code: Reason) {
  const [message, messageAr] = messages[code];
  return { code, message, messageAr };
}

const slot = { weekday: true, startsAt: true, endsAt: true } as const;
const lectureTimes = { where: { sectionId: null }, select: slot } as const;
const seatCount = {
  select: {
    enrollments: {
      where: {
        status: {
          in: ["ENROLLED", "COMPLETED"] as ("ENROLLED" | "COMPLETED")[],
        },
      },
    },
  },
} as const;

export async function myTerms(db: Database, userId: string): Promise<Term[]> {
  const rows = await db.studentTerm.findMany({
    where: { student: { userId } },
    orderBy: { term: { startsOn: "desc" } },
    select: {
      term: {
        select: {
          id: true,
          startYear: true,
          season: true,
          startsOn: true,
          endsOn: true,
        },
      },
    },
  });
  return rows.map(({ term }) => ({
    ...term,
    startsOn: term.startsOn.toISOString(),
    endsOn: term.endsOn.toISOString(),
  }));
}

export async function evaluate(
  tx: Transaction,
  userId: string,
  termId: string,
  offeringId: string | undefined,
  now: Date,
  reviewingId?: string,
): Promise<RegistrationPreview> {
  const record = await tx.studentTerm.findFirstOrThrow({
    where: { termId, student: { userId } },
    select: {
      studentId: true,
      groupCode: true,
      sectionCode: true,
      student: {
        select: {
          status: true,
          currentProgramId: true,
          admissionYear: true,
          admissionProgramId: true,
        },
      },
      term: {
        select: {
          startsOn: true,
          archived: true,
          startYear: true,
          season: true,
        },
      },
      level: {
        select: {
          program: { select: { id: true, facultyId: true, active: true } },
        },
      },
      facultyTerm: { include: { faculty: { select: { active: true } } } },
      enrollments: {
        where: {
          status: { notIn: ["CANCELLED", "REJECTED", "DROPPED"] },
          ...(reviewingId
            ? {
                NOT: {
                  id: reviewingId,
                  status: { in: ["PENDING_REVIEW", "WAITLISTED"] },
                },
              }
            : {}),
        },
        select: {
          courseId: true,
          status: true,
          credits: true,
          offering: { select: { meetings: lectureTimes } },
          section: { select: { meetings: { select: slot } } },
        },
      },
    },
  });
  const policy = { ...record.facultyTerm, term: record.term };
  const program = record.level.program;
  if (program.facultyId !== policy.facultyId) throw notFound();
  const priorTerms = await tx.studentTerm.findMany({
    where: {
      studentId: record.studentId,
      term: { startsOn: { lt: record.term.startsOn } },
    },
    orderBy: { term: { startsOn: "desc" } },
    select: {
      enrollments: {
        where: {
          status: { in: ["COMPLETED", "WITHDRAWN"] },
          publishedAt: { lte: now },
        },
        select: {
          courseId: true,
          credits: true,
          status: true,
          band: { select: { points: true, passes: true, gpaMode: true } },
        },
      },
    },
  });
  const imported = await tx.priorAttempt.findMany({
    where: {
      studentId: record.studentId,
      publishedAt: { lte: now },
      batch: { programId: program.id },
    },
    select: {
      startYear: true,
      season: true,
      courseId: true,
      credits: true,
      band: {
        select: { code: true, points: true, passes: true, gpaMode: true },
      },
    },
  });
  const termNumber = (t: { startYear: number; season: string }) =>
    t.startYear * 3 + ["FALL", "SPRING", "SUMMER"].indexOf(t.season);
  const previous = imported.filter(
    (a) => termNumber(a) < termNumber(record.term),
  );
  if (previous.length)
    priorTerms.push({
      enrollments: previous.map((a) => ({
        ...a,
        status:
          a.band.code === "W" ? ("WITHDRAWN" as const) : ("COMPLETED" as const),
        band:
          a.band.code === "W"
            ? { ...a.band, gpaMode: "EXCLUDE" as const }
            : a.band,
      })),
    });
  const history = academicHistory(priorTerms, policy);
  const incomplete =
    (record.student.admissionYear < record.term.startYear ||
      record.student.admissionProgramId !== program.id) &&
    !priorTerms.some((t) => t.enrollments.length);
  if (incomplete) history.limit = null;
  const edition = await tx.academicImport.findFirst({
    where: {
      kind: "CURRICULUM",
      programId: program.id,
      cohort: record.student.admissionYear,
      snapshot: { path: ["package", "coverage"], equals: "FULL" },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { snapshot: true },
  });
  const plan = (
    edition?.snapshot as
      | { package?: { coverage: string; courses: { code: string }[] } }
      | undefined
  )?.package;
  const approved =
    plan?.coverage === "FULL" ? new Set(plan.courses.map((c) => c.code)) : null;
  const active = record.enrollments.filter(
    (e) => e.status === "ENROLLED" || e.status === "COMPLETED",
  );
  const load = active.reduce(
    (total, e) => total.add(e.credits),
    new Prisma.Decimal(0),
  );
  const current = new Map(
    record.enrollments.map((e) => [e.courseId, e.status]),
  );
  const window =
    policy.archived || record.term.archived
      ? "CLOSED"
      : registrationWindow(policy, now);
  const common: Reason[] = [];
  if (record.student.status !== "ACTIVE") common.push("STUDENT_INACTIVE");
  if (
    !program.active ||
    !policy.faculty.active ||
    program.id !== record.student.currentProgramId
  )
    common.push("PROGRAM_INACTIVE");
  if (window === "CLOSED") common.push("WINDOW_CLOSED");
  if (window === "LATE") common.push("LATE_REVIEW_REQUIRED");
  if (incomplete) common.push("HISTORY_INCOMPLETE");
  else if (history.limit === null) common.push("CREDIT_LIMIT_UNKNOWN");

  // Match the academic term, not the host faculty. A program can use shared teaching.
  const scope = { OR: [{ programId: null }, { programId: program.id }] };
  const offerings = await tx.offering.findMany({
    where: {
      id: offeringId,
      state: "OPEN",
      facultyTerm: {
        termId,
        archived: false,
        term: { archived: false },
        faculty: { active: true },
      },
      course: {
        archived: false,
        programCourses: { some: { programId: program.id, active: true } },
      },
      OR: [{ sections: { none: {} } }, { sections: { some: scope } }],
    },
    orderBy: [{ course: { code: "asc" } }, { code: "asc" }, { id: "asc" }],
    select: {
      id: true,
      code: true,
      courseId: true,
      capacity: true,
      _count: seatCount,
      waitlistEnabled: true,
      enrollments: {
        where: { status: "WAITLISTED" },
        orderBy: [{ queuedAt: "asc" }, { id: "asc" }],
        take: 1,
        select: { id: true, queuedAt: true },
      },
      doctor: { select: { nameEn: true, nameAr: true } },
      course: {
        select: {
          code: true,
          titleEn: true,
          titleAr: true,
          credits: true,
          prerequisites: {
            select: {
              requiredCourseId: true,
              requiredCourse: { select: { code: true } },
            },
          },
        },
      },
      meetings: lectureTimes,
      sections: {
        where: scope,
        select: {
          id: true,
          groupCode: true,
          sectionCode: true,
          capacity: true,
          _count: seatCount,
          meetings: { select: slot },
        },
      },
    },
  });
  if (offeringId && !offerings.length) throw notFound();
  const review = reviewingId
    ? await tx.enrollment.findUnique({
        where: { id: reviewingId },
        select: { requestedAt: true, status: true },
      })
    : null;
  const items = offerings.map((o) => {
    const reasons = [...common];
    if (approved && !approved.has(o.course.code))
      reasons.push("OUTSIDE_COHORT_PLAN");
    const { prerequisites, credits, ...course } = o.course;
    const missingPrerequisites = prerequisites
      .filter((p) => !history.passed.has(p.requiredCourseId))
      .map((p) => p.requiredCourse.code)
      .sort();
    if (missingPrerequisites.length) reasons.push("MISSING_PREREQUISITE");
    if (history.passed.has(o.courseId) && !policy.allowImprovement)
      reasons.push("IMPROVEMENT_DISABLED");
    const status = current.get(o.courseId);
    if (status === "ENROLLED") reasons.push("ALREADY_ENROLLED");
    else if (status === "WAITLISTED") reasons.push("ALREADY_WAITLISTED");
    else if (status === "PENDING_REVIEW") reasons.push("PENDING_REVIEW");
    else if (status) reasons.push("ATTEMPT_EXISTS");
    if (
      status !== "ENROLLED" &&
      history.limit &&
      load.add(credits).gt(history.limit)
    )
      reasons.push("CREDIT_LIMIT_EXCEEDED");

    const availableSeats = Math.max(0, o.capacity - o._count.enrollments);
    if (!availableSeats) reasons.push("OFFERING_FULL");
    const head = o.enrollments[0];
    if (
      o.waitlistEnabled &&
      head &&
      head.id !== reviewingId &&
      !(
        review?.status === "PENDING_REVIEW" &&
        head.queuedAt &&
        review.requestedAt < head.queuedAt
      )
    )
      reasons.push("QUEUE_PRIORITY");
    const busy = active
      .filter((e) => e.courseId !== o.courseId)
      .flatMap((e) => [...e.offering.meetings, ...(e.section?.meetings ?? [])]);
    if (!o.meetings.length) reasons.push("SCHEDULE_MISSING");
    if (conflicts(o.meetings, busy)) reasons.push("TIMETABLE_CONFLICT");
    const choice = o.sections.length
      ? chooseSection(
          o.sections,
          record.groupCode,
          record.sectionCode,
          history.attempted.has(o.courseId),
          [...busy, ...o.meetings],
        )
      : null;
    if (choice?.reason && !reasons.includes(choice.reason))
      reasons.push(choice.reason);
    // Ignore only capacity when checking whether a seat-less request may enter the queue.
    const fits =
      !o.sections.length ||
      !!chooseSection(
        o.sections.map((s) => ({ ...s, capacity: s.capacity + 1 })),
        record.groupCode,
        record.sectionCode,
        history.attempted.has(o.courseId),
        [...busy, ...o.meetings],
      ).section;
    const canWaitlist =
      o.waitlistEnabled &&
      fits &&
      reasons.some((r) =>
        ["OFFERING_FULL", "SECTION_FULL", "QUEUE_PRIORITY"].includes(r),
      ) &&
      reasons.every((r) =>
        [
          "OFFERING_FULL",
          "SECTION_FULL",
          "QUEUE_PRIORITY",
          "LATE_REVIEW_REQUIRED",
        ].includes(r),
      );
    return {
      canWaitlist,
      offeringId: o.id,
      offeringCode: o.code,
      course: { ...course, credits: credits.toNumber() },
      doctor: o.doctor,
      availableSeats,
      section: choice?.section ?? null,
      eligible: reasons.length === 0,
      reasons: reasons.map(describe),
      missingPrerequisites,
    };
  });
  return {
    changeKind: changeKind(policy, now),
    dropFrom: policy.addDropFrom.toISOString(),
    dropUntil: policy.addDropUntil.toISOString(),
    withdrawUntil: policy.withdrawUntil.toISOString(),
    closesAt:
      window === "CLOSED"
        ? null
        : (closesAt(policy, now)?.toISOString() ?? null),
    termId,
    window,
    checkedAt: now.toISOString(),
    creditLimit: history.limit?.toNumber() ?? null,
    enrolledCredits: load.toNumber(),
    remainingCredits: history.limit
      ? Math.max(0, history.limit.sub(load).toNumber())
      : null,
    offerings: items,
  };
}

export function registrationPreview(
  db: Database,
  userId: string,
  termId: string,
  offeringId?: string,
): Promise<RegistrationPreview> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return evaluate(tx, userId, termId, offeringId, new Date());
    },
    { isolationLevel: "RepeatableRead", timeout: 10000 },
  );
}
