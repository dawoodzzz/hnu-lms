import {
  Prisma,
  type FacultyTerm,
  type GradeBand,
  type Meeting,
  type Enrollment,
} from "../../generated/prisma/client.ts";

type HistoryRow = Pick<Enrollment, "courseId" | "credits" | "status"> & {
  band: Pick<GradeBand, "points" | "passes" | "gpaMode"> | null;
};

// The caller only supplies published results from earlier terms.
export function summarize(terms: { enrollments: HistoryRow[] }[]) {
  const passed = new Set<string>();
  const attempted = new Set<string>();
  const best = new Map<
    string,
    { credits: Prisma.Decimal; points: Prisma.Decimal }
  >();
  let unresolved = false;
  for (const { enrollments } of terms) {
    for (const { courseId, status, band, credits } of enrollments) {
      if (status === "COMPLETED") {
        attempted.add(courseId);
        if (band?.passes === true) passed.add(courseId);
      }
      if (status === "WITHDRAWN") continue;
      if (!band || band.gpaMode === "PENDING") unresolved = true;
      if (band?.gpaMode !== "COUNT" || credits.isZero()) continue;
      const previous = best.get(courseId);
      if (!previous || band.points.gt(previous.points))
        best.set(courseId, { credits, points: band.points });
    }
  }
  let total = new Prisma.Decimal(0),
    weighted = new Prisma.Decimal(0);
  for (const { credits, points } of best.values()) {
    total = total.add(credits);
    weighted = weighted.add(credits.mul(points));
  }
  const cgpa = unresolved || total.isZero() ? null : weighted.div(total);
  return { passed, attempted, cgpa, unresolved, total };
}
export function academicHistory(
  terms: { enrollments: HistoryRow[] }[],
  policy: FacultyTerm,
) {
  const { passed, attempted, cgpa } = summarize(terms);
  // Compare at full precision. A missing GPA is different from zero earned points.
  const limit = !terms.length
    ? policy.entrantLimit
    : cgpa === null
      ? null
      : cgpa.lt(policy.lowCutoff)
        ? policy.lowLimit
        : cgpa.lt(policy.highCutoff)
          ? policy.standardLimit
          : policy.highLimit;
  return { passed, attempted, cgpa, limit };
}

export function registrationWindow(policy: FacultyTerm, now: Date) {
  if (policy.registerFrom <= now && now < policy.registerUntil)
    return "REGISTRATION";
  if (policy.addDropFrom <= now && now < policy.addDropUntil) return "ADD_DROP";
  if (policy.lateUntil && now >= policy.registerUntil && now < policy.lateUntil)
    return "LATE";
  if (
    policy.extensionUntil &&
    now >= lastDeadline(policy) &&
    now < policy.extensionUntil
  )
    return "LATE";
  return "CLOSED";
}

export type Slot = Pick<Meeting, "weekday" | "startsAt" | "endsAt">;
function overlaps(a: Slot, b: Slot) {
  return (
    a.weekday === b.weekday && a.startsAt < b.endsAt && b.startsAt < a.endsAt
  );
}

export function conflicts(slots: Slot[], busy: Slot[]) {
  return slots.some(
    (a, i) =>
      busy.some((b) => overlaps(a, b)) ||
      slots.some((b, j) => j < i && overlaps(a, b)),
  );
}

type Lab = {
  id: string;
  groupCode: string;
  sectionCode: string;
  capacity: number;
  _count: { enrollments: number };
  meetings: Slot[];
};

export function chooseSection(
  sections: Lab[],
  group: string | null,
  section: string | null,
  repeat: boolean,
  busy: Slot[],
) {
  const matching = sections.filter(
    (s) => repeat || (s.groupCode === group && s.sectionCode === section),
  );
  if (!matching.length) return { reason: "NO_MATCHING_SECTION" } as const;
  const free = matching.filter((s) => s.capacity > s._count.enrollments);
  if (!free.length) return { reason: "SECTION_FULL" } as const;
  const scheduled = free.filter((s) => s.meetings.length > 0);
  if (!scheduled.length) return { reason: "SCHEDULE_MISSING" } as const;
  const seats = (s: Lab) => s.capacity - s._count.enrollments;
  const selected = scheduled
    .filter((s) => !conflicts(s.meetings, busy))
    .sort((a, b) => seats(b) - seats(a) || a.id.localeCompare(b.id))[0];
  if (!selected) return { reason: "TIMETABLE_CONFLICT" } as const;
  return {
    section: {
      id: selected.id,
      groupCode: selected.groupCode,
      sectionCode: selected.sectionCode,
      availableSeats: seats(selected),
    },
  } as const;
}
export function lastDeadline(p: FacultyTerm) {
  return new Date(
    Math.max(+p.registerUntil, +p.addDropUntil, +(p.lateUntil ?? 0)),
  );
}
export function closesAt(p: FacultyTerm, now: Date) {
  const window = registrationWindow(p, now);
  if (window === "ADD_DROP") return p.addDropUntil;
  if (window === "REGISTRATION") return p.registerUntil;
  if (window === "LATE")
    return now >= lastDeadline(p) ? p.extensionUntil : p.lateUntil;
  return null;
}
export function changeKind(
  p: FacultyTerm & { term: { archived: boolean } },
  now: Date,
) {
  if (
    p.archived ||
    p.term.archived ||
    now < p.addDropFrom ||
    now >= p.withdrawUntil
  )
    return null;
  return now < p.addDropUntil ? "DROP" : "WITHDRAW";
}
