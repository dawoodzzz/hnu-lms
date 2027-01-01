import writeExcelFile, {
  type Row,
  type Sheet,
  type FileContent,
} from "write-excel-file/node";
import { audit, type Database, type Transaction } from "../../db.ts";
import { ApiError, forbidden } from "../../http.ts";
import { campusTime } from "../academics/schedule.ts";
import { type Principal, offeringScope } from "../auth/access.ts";

import { memberScope, activityScope, audience, nowCairo } from "./common.ts";

function snapshot(tx: Transaction, actor: Principal, id: string) {
  return tx.offering.findFirstOrThrow({
    where: { id, ...offeringScope(actor) },
    select: {
      code: true,

      course: { select: { code: true, titleEn: true } },
      facultyTerm: {
        select: { term: { select: { season: true, startsOn: true } } },
      },
      assessments: {
        where: activityScope(actor),
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          kind: true,
          title: true,
          sectionId: true,
          maxScore: true,
          publishedAt: true,
        },
      },
      meetings: {
        where: audience(actor),
        select: {
          id: true,
          kind: true,
          startsAt: true,
          sectionId: true,
          section: { select: { sectionCode: true } },
          sessions: { select: { heldOn: true, mode: true } },
        },
      },
      enrollments: {
        where: memberScope(actor),
        orderBy: { studentTerm: { student: { studentNo: "asc" } } },
        select: {
          id: true,
          status: true,
          sectionId: true,
          percentage: true,
          publishedAt: true,
          section: { select: { sectionCode: true } },
          band: { select: { code: true } },
          studentTerm: {
            select: {
              student: {
                select: {
                  studentNo: true,
                  currentProgram: { select: { name: true } },
                  user: { select: { nameEn: true, nameAr: true, email: true } },
                },
              },
            },
          },
          results: {
            where: { assessment: { offeringId: id, ...activityScope(actor) } },
            select: {
              assessmentId: true,
              score: true,
              releasedAt: true,
              submittedAt: true,
              revision: true,
            },
          },
          attendance: {
            where: { meeting: { offeringId: id } },
            select: { meetingId: true, heldOn: true, mark: true },
          },
        },
      },
    },
  });
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;
type Column = [heading: string, width: number, format?: string];
type Values = (string | number | null)[];

const studentColumns: Column[] = [
  ["Student ID", 23],
  ["Student name", 33],
  ["Section", 13],
];
const label = (s: string) =>
  s.charAt(0) + s.slice(1).toLowerCase().replaceAll("_", " ");
const key = (id: string, date: Date) =>
  id + "/" + date.toISOString().slice(0, 10);

function table(
  sheet: string,
  title: string,
  note: string,
  columns: Column[],
  rows: Values[],
): Sheet<FileContent> {
  const alignment = columns.map(([, width], i) =>
    i > 0 && width <= 28 ? ("center" as const) : ("left" as const),
  );
  const data: Row[] = [
    [
      {
        value: sheet + "   |   " + title,
        columnSpan: columns.length,
        backgroundColor: "#1E2D57",
        textColor: "#FFFFFF",
        fontWeight: "bold",
        height: 32,
        fontSize: 14,
        indent: 1,
        alignVertical: "center",
      },
    ],
    [
      {
        value: note,
        columnSpan: columns.length,
        backgroundColor: "#EEEBFC",
        textColor: "#403579",
        height: 28,
        fontSize: 11,
        indent: 1,
        alignVertical: "center",
        wrap: true,
      },
    ],
    columns.map(([value], i) => ({
      value,
      backgroundColor: "#51449B",
      textColor: "#FFFFFF",
      fontWeight: "bold",
      height: 36,
      wrap: true,
      alignVertical: "center",
      align: alignment[i],
    })),
  ];
  rows.forEach((row, index) => {
    const lines = row.reduce<number>((n, value, i) => {
      if (typeof value !== "string") return n;
      return Math.max(n, Math.ceil(value.length / (columns[i]![1] - 3)));
    }, 1);
    data.push(
      row.map((value, i) => {
        const style = {
          height: Math.min(400, 8 + 16 * lines),
          align: alignment[i],
          wrap: true,
          alignVertical: "center" as const,
          backgroundColor: index % 2 ? "#F2F5FC" : "#FFFFFF",
          textColor: "#21345A",
        };
        // Text is always literal, including IDs with leading zeros and titles beginning with "=".
        return typeof value === "number"
          ? { ...style, value, type: Number, format: columns[i]?.[2] }
          : { ...style, value: value ?? undefined, type: String };
      }),
    );
  });
  return {
    sheet,
    data,
    columns: columns.map(([, width]) => ({ width })),
    stickyRowsCount: 3,
    stickyColumnsCount: 2,
    showGridLines: false,
    orientation: "landscape",
    autoFilter: {
      from: { row: 3, column: 1 },
      to: { row: data.length, column: columns.length },
    },
  };
}

function classDates(group: Snapshot) {
  // Include historical manual registers even if they predate attendance sessions.
  const dates = new Map(
    group.meetings.map((m) => [m.id, new Map<string, Date>()]),
  );
  for (const e of group.enrollments)
    for (const a of e.attendance)
      dates.get(a.meetingId)?.set(key(a.meetingId, a.heldOn), a.heldOn);
  return group.meetings
    .flatMap((m) => {
      const days = dates.get(m.id)!;
      for (const s of m.sessions) {
        const k = key(m.id, s.heldOn);
        if (s.mode === "SKIPPED") days.delete(k);
        else days.set(k, s.heldOn);
      }
      const time = campusTime(m.startsAt).slice(0, 5);
      const section = m.section ? " · Sec " + m.section.sectionCode : "";
      return Array.from(days, ([id, date]) => ({
        id,
        sectionId: m.sectionId,
        heading:
          date.toISOString().slice(0, 10) +
          " " +
          time +
          "\n" +
          label(m.kind) +
          section,
      }));
    })
    .sort(
      (a, b) => a.heading.localeCompare(b.heading) || a.id.localeCompare(b.id),
    );
}

function records(group: Snapshot, dates = classDates(group)) {
  return group.enrollments.map((e) => {
    const marks = new Map(
      e.attendance.map((a) => [key(a.meetingId, a.heldOn), a.mark]),
    );
    const counts = { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 };
    const entries = dates.map((d) => {
      if (d.sectionId && d.sectionId !== e.sectionId) return "N/A";
      const mark = marks.get(d.id);
      if (!mark) return null;
      counts[mark]++;
      return label(mark);
    });
    const byTask = new Map(e.results.map((r) => [r.assessmentId, r]));
    const tasks = group.assessments.filter(
      (a) => !a.sectionId || a.sectionId === e.sectionId,
    );
    const grades = tasks
      .filter((a) => a.publishedAt)
      .map((a) => {
        const r = byTask.get(a.id);
        return {
          id: a.id,
          score: r?.score?.toNumber() ?? null,
          released: !!r?.releasedAt,
          submitted: !!r?.submittedAt,
        };
      });
    const count = (kind: string) =>
      tasks.filter(
        (a) =>
          a.kind === kind && a.publishedAt && byTask.get(a.id)?.score != null,
      ).length;
    const student = e.studentTerm.student;
    const summary = {
      id: e.id,
      finalMark: e.publishedAt ? (e.percentage?.toNumber() ?? null) : null,
      finalBand: e.publishedAt ? (e.band?.code ?? null) : null,
      studentNo: student.studentNo,
      name: student.user.nameEn,
      section: e.section?.sectionCode ?? null,
      attended: counts.PRESENT + counts.LATE,
      absent: counts.ABSENT,
      excused: counts.EXCUSED,
      quizzes: count("QUIZ"),
      assignments: count("ASSIGNMENT"),
      submitted: grades.filter((g) => g.submitted).length,
      grades,
    };
    return { e, counts, entries, byTask, tasks, summary };
  });
}
export async function gradebook(db: Database, actor: Principal, id: string) {
  if (!["TA", "DOCTOR"].includes(actor.role)) throw forbidden();
  const group = await db.$transaction((tx) => snapshot(tx, actor, id), {
    isolationLevel: "RepeatableRead",
    timeout: 15000,
  });
  return {
    items: group.assessments
      .filter((a) => a.publishedAt)
      .map((a) => ({
        id: a.id,
        title: a.title,
        kind: a.kind,
        maxScore: a.maxScore.toNumber(),
        sectionId: a.sectionId,
      })),
    students: records(group).map((r) => r.summary),
  };
}

function workbook(group: Snapshot) {
  const {
    course,
    facultyTerm: { term },
    assessments,
    enrollments,
  } = group;
  const semester = label(term.season) + " " + term.startsOn.getUTCFullYear();
  const title = [
    course.code,
    course.titleEn,
    "Group " + group.code,
    semester,
    nowCairo(),
  ].join("   ·   ");
  const name =
    ["HNU", course.code, group.code, semester]
      .join("-")
      .replace(/[^a-z0-9_-]+/gi, "-") + ".xlsx";
  const dates = classDates(group);
  // Limit the size of the generated matrix before allocating the cells in memory.
  if (
    dates.length + 8 > 16384 ||
    enrollments.length * (19 + assessments.length * 10 + dates.length) >
      1_000_000
  )
    throw new ApiError(413, "This group is too large for one Excel workbook.");
  const students: Values[] = [],
    grades: Values[] = [],
    attendance: Values[] = [];
  for (const { e, counts, entries, byTask, tasks, summary } of records(
    group,
    dates,
  )) {
    const { studentNo, user, currentProgram } = e.studentTerm.student;
    const identity = [studentNo, user.nameEn, e.section?.sectionCode ?? null];
    attendance.push([
      ...identity,
      counts.PRESENT,
      counts.LATE,
      counts.ABSENT,
      counts.EXCUSED,
      summary.attended,
      ...entries,
    ]);
    students.push([
      ...identity,
      user.nameAr,
      user.email,
      currentProgram.name,
      label(e.status),
      summary.quizzes,
      summary.assignments,
      summary.submitted,
      e.publishedAt ? (e.percentage?.toNumber() ?? null) : null,
      e.publishedAt ? (e.band?.code ?? null) : null,
      summary.attended,
      summary.absent,
      summary.excused,
    ]);
    for (const task of tasks) {
      const r = byTask.get(task.id);
      const status = !task.publishedAt
        ? "Draft activity"
        : r?.releasedAt
          ? "Released"
          : r?.score != null
            ? "Unreleased"
            : r?.submittedAt
              ? "Submitted"
              : "Not graded";
      grades.push([
        ...identity,
        task.title,
        label(task.kind),
        task.maxScore.toNumber(),

        r?.score?.toNumber() ?? null,
        status,
        r?.submittedAt ? nowCairo(r.submittedAt) : null,
      ]);
    }
  }
  const sheets = [
    table(
      "Students",
      title,
      students.length
        ? "Counts reflect marked activities and submitted work. Final marks appear after faculty publication."
        : "This group has no enrolled or completed students.",
      [
        ...studentColumns,
        ["Arabic name", 33],
        ["University email", 42],
        ["Program", 38],
        ["Enrollment", 18],
        ["Quizzes marked", 18],
        ["Assignments marked", 21],
        ["Submissions", 16],
        ["Final mark / 100", 18],
        ["Final grade", 17],
        ["Attended", 16],
        ["Absent", 14],
        ["Excused", 14],
      ],
      students,
    ),
    table(
      "Grades",
      title,
      assessments.length
        ? "Private marking record. Blank scores are ungraded. Zero is a recorded mark. Submission dates use Cairo time."
        : "No assessments have been created for this group.",
      [
        ...studentColumns,
        ["Assessment", 44],
        ["Type", 21],
        ["Maximum", 16],

        ["Score", 14],
        ["Status", 21],
        ["Submitted on", 20],
      ],
      grades,
    ),
    table(
      "Attendance",
      title,
      dates.length
        ? "Attended includes present and late. Excused, unmarked and skipped classes are excluded. Blank means unmarked. N/A means another section."
        : "No attendance sessions to report.",
      [
        ...studentColumns,
        ["Present", 15],
        ["Late", 12],
        ["Absent", 14],
        ["Excused", 15],
        ["Attended", 14],
        ...dates.map((d): Column => [d.heading, 28]),
      ],
      attendance,
    ),
  ];
  return { name, sheets };
}

export async function courseExport(db: Database, actor: Principal, id: string) {
  if (!["DOCTOR", "TA"].includes(actor.role)) throw forbidden();
  const group = await db.$transaction((tx) => snapshot(tx, actor, id), {
    isolationLevel: "RepeatableRead",
    timeout: 15000,
  });
  const { name, sheets } = workbook(group);
  const bytes = await writeExcelFile(sheets).toBuffer();
  await audit(db, actor.id, "export_course", id, "offering");
  return { name, bytes };
}
