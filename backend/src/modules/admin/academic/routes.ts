import { imports } from "./imports.ts";
import { scale } from "./scale.ts";
import { Router } from "express";
import { z } from "zod";
import { audit, type Database } from "../../../db.ts";
import { uuid, pagination } from "../../../http.ts";
import { facultyScope } from "../../auth/access.ts";
import { catalog } from "./catalog.ts";
import { teaching } from "./teaching.ts";
import { lockAcademicWrite } from "../../registration/requests.ts";
import { evaluate } from "../../registration/preview.ts";
import type { Scope } from "./common.ts";

const windows = [
  "registerFrom",
  "registerUntil",
  "addDropFrom",
  "addDropUntil",
  "lateUntil",
  "withdrawUntil",
] as const;
const cairo = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const seats = { select: { enrollments: { where: { status: "ENROLLED" as const } } } };
const filters = z.object({ facultyId: uuid, termId: uuid.optional() });
const selectPerson = {
  id: true,
  nameEn: true,
  nameAr: true,
  role: true,
  state: true,
  employeeNo: true,
} as const;
const actions = new Set(["groups", "sections", "meetings", "remove-meeting", "placements", "enroll"]);
export function academicAdmin(db: Database) {
  const router = Router();
  router.use("/imports", imports(db));
  router.get("/scales", async (req, res) => {
    const facultyId = facultyScope(req.actor, uuid.parse(req.query.facultyId));
    const data = await db.gradeBand.findMany({
      where: { facultyId },
      orderBy: [{ version: "desc" }, { minPct: "desc" }],
      select: { version: true, code: true, minPct: true, points: true, passes: true, gpaMode:true },
    });
    res.json({
      data: {
        bands: data,
        defaults: scale
          .filter(([, v]) => v !== undefined)
          .map(([code, minPct, points]) => ({ code, minPct, points })),
      },
    });
  });
  router.get("/", async (req, res) => {
    const { facultyId, termId } = filters.parse(req.query);
    facultyScope(req.actor, facultyId);
    const root = req.actor.role === "SUPER_ADMIN";
    const [terms, settings, levels, staff, courses, groups] = await db.$transaction([
      db.term.findMany({
        orderBy: { startsOn: "desc" },
        include: { _count: { select: { facultyTerms: true } } },
      }),
      db.facultyTerm.findMany({ where: { facultyId } }),
      db.level.findMany({ where: { program: { facultyId } }, orderBy: { number: "asc" } }),
      db.user.findMany({
        where: { facultyId, role: { in: ["DOCTOR", "TA"] } },
        select: selectPerson,
        orderBy: { nameEn: "asc" },
      }),
      db.course.findMany({
        where: root ? {} : { programCourses: { some: { program: { facultyId } } } },
        orderBy: { code: "asc" },
        include: {
          prerequisites: { select: { requiredCourseId: true, requiredCourse: { select: { code: true } } } },
          programCourses: { include: { program: { select: { facultyId: true } } } },
          offerings: { select: { state: true, facultyTerm: { select: { facultyId: true } } } },
        },
      }),
      db.offering.findMany({
        where: { facultyTerm: { facultyId, termId }, ...(termId ? {} : { id: { in: [] } }) },
        orderBy: [{ course: { code: "asc" } }, { code: "asc" }],
        include: {
          _count: seats,
          sections: {
            orderBy: { sectionCode: "asc" },
            include: { _count: seats, assistants: { select: { taId: true } } },
          },
          meetings: {
            orderBy: [{ weekday: "asc" }, { startsAt: "asc" }],
            include: { _count: { select: { attendance: true, sessions: true } } },
          },
        },
      }),
    ]);
    res.json({
      data: {
        terms: terms.map(({ _count, ...term }) => ({ ...term, locked: _count.facultyTerms > 0 })),
        levels,
        staff,
        policies: settings.map((p) => ({
          ...p,
          ...Object.fromEntries(windows.map((k) => [k, p[k] ? cairo.format(p[k]).replace(" ", "T") : null])),
        })),
        courses: courses.map(({ programCourses, offerings, prerequisites, ...c }) => {
          const shared =
            programCourses.some((l) => l.program.facultyId !== facultyId) ||
            offerings.some((o) => o.facultyTerm.facultyId !== facultyId);
          return {
            ...c,
            canEdit: root || !shared,
            locked: offerings.some((o) => o.state !== "DRAFT"),
            plans: programCourses
              .filter((l) => l.program.facultyId === facultyId)
              .map(({ program, ...l }) => l),
            requirements: prerequisites.map((p) => ({ id: p.requiredCourseId, code: p.requiredCourse.code })),
          };
        }),
        groups: groups.map((g) => ({
          ...g,
          meetings: g.meetings.map((m) => ({
            ...m,
            startsAt: m.startsAt.toISOString().slice(11, 16),
            endsAt: m.endsAt.toISOString().slice(11, 16),
          })),
        })),
      },
    });
  });
  router.get("/registration-options", async (req, res) => {
    const { facultyId, studentTermId } = z
      .strictObject({ facultyId: uuid, studentTermId: uuid })
      .parse(req.query);
    facultyScope(req.actor, facultyId);
    const data = await db.$transaction(
      async (tx) => {
        const record = await tx.studentTerm.findFirstOrThrow({
          where: {
            id: studentTermId,
            facultyTerm: { facultyId },
            student: { currentProgram: { facultyId }, user: { state: "ACTIVE" } },
          },
          select: { termId: true, student: { select: { userId: true } } },
        });
        return evaluate(tx, record.student.userId, record.termId, undefined, new Date());
      },
      { isolationLevel: "RepeatableRead", timeout: 10000 },
    );
    res.json({ data });
  });
  router.get("/students", async (req, res) => {
    const { facultyId, termId, programId, q } = filters
      .extend({ termId: uuid, programId: uuid.optional(), q: z.string().trim().max(140).optional() })
      .parse(req.query);
    facultyScope(req.actor, facultyId);
    const search = { contains: q, mode: "insensitive" as const };
    const where = {
      currentProgram: { facultyId },
      currentProgramId: programId,
      ...(q
        ? {
            OR: [
              { studentNo: search },
              { user: { nameEn: search } },
              { user: { nameAr: search } },
              { user: { email: search } },
            ],
          }
        : {}),
    };
    const [rows, total] = await db.$transaction([
      db.student.findMany({
        where,
        orderBy: { studentNo: "asc" },
        ...pagination.parse(req.query),
        select: {
          id: true,
          studentNo: true,
          currentProgramId: true,
          status: true,
          admissionYear: true,
          user: { select: selectPerson },
          terms: {
            where: { termId, facultyTerm: { facultyId } },
            include: {
              enrollments: {
                where: { status: { in: ["ENROLLED", "PENDING_REVIEW", "WAITLISTED"] } },
                select: {
                  offeringId: true,
                  courseId: true,
                  status: true,
                  course: { select: { code: true } },
                  offering: { select: { code: true } },
                },
              },
            },
          },
        },
      }),
      db.student.count({ where }),
    ]);
    res.json({ data: { rows, total } });
  });
  router.post("/:action", async (req, res) => {
    const action = String(req.params.action);
    const facultyId = uuid.parse(req.query.facultyId);
    facultyScope(req.actor, facultyId);
    const result = await db.$transaction(
      async (tx) => {
        await lockAcademicWrite(tx);
        await tx.faculty.findFirstOrThrow({ where: { id: facultyId, active: true } });
        const s: Scope = { tx, actor: req.actor, facultyId, root: req.actor.role === "SUPER_ADMIN" };
        const row = await (actions.has(action) ? teaching : catalog)(s, action, req.body);
        if (action !== "placements" && action !== "enroll")
          await audit(
            tx,
            req.actor.id,
            action === "archive"
              ? req.body.archived
                ? "archive"
                : "restore"
              : "save_" + action.replace("-", "_"),
            row.id,
            action === "archive" ? req.body.entity : action,
          );
        return { id: row.id, ...("count" in row ? { count: row.count } : {}) };
      },
      { timeout: 20000 },
    );
    res.json({ data: result });
  });
  return router;
}
