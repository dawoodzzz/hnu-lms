import type { Transaction } from "../../../db.ts";
import { forbidden } from "../../../http.ts";
import { type Curriculum, Report, hours, sum } from "./packageFormat.ts";

function diff(row: object | undefined | null, data: Record<string, unknown>) {
  if (!row) return [];
  return Object.entries(data)
    .filter(([field, value]) => {
      const previous = (row as Record<string, unknown>)[field];
      return typeof value === "number" ? Number(previous) !== value : previous !== value;
    })
    .map(([field]) => field);
}
export async function inspectPlan(
  tx: Transaction,
  p: Curriculum,
  root: boolean,
  scope: string | undefined,
  r: Report,
) {
  const { sourcePage: fp, ...facultyData } = p.faculty;
  const { sourcePage: pp, nameAr, ...programData } = p.program;
  const faculty = await tx.faculty.findUnique({ where: { code: p.faculty.code } });
  if (!root && (!scope || scope !== faculty?.id)) throw forbidden();
  const named = await tx.faculty.findUnique({ where: { name: p.faculty.name } });
  if (named && named.id !== faculty?.id)
    r.reject(p.faculty.code, "Faculty name belongs to another code.", fp);
  r.compare(
    "Faculty",
    p.faculty.code,
    fp,
    faculty,
    diff(faculty, { ...facultyData, active: true }),
    p.faculty.name,
  );
  const program = faculty
    ? await tx.program.findUnique({
        where: { facultyId_code: { facultyId: faculty.id, code: p.program.code } },
        include: { levels: true },
      })
    : null;
  if (
    faculty &&
    (await tx.program.count({
      where: { facultyId: faculty.id, name: p.program.name, code: { not: p.program.code } },
    }))
  )
    r.reject(p.program.code, "Program name belongs to another code.", pp);
  if (p.program.electiveCredits > p.program.graduationCredits)
    r.reject(p.program.code, "Elective credits exceed graduation credits.", pp);
  r.compare(
    "Program",
    p.program.code,
    pp,
    program,
    diff(program, { ...programData, active: true }),
    p.program.name + " · " + nameAr,
  );
  const levels = new Map((program?.levels ?? []).map((l) => [l.number, l]));
  const minima = new Map((program?.levels ?? []).map((l) => [Number(l.minCredits), l.number]));
  const supplied = new Set<number>();
  for (const { number, label, minCredits, sourcePage } of p.levels) {
    const row = levels.get(number);
    if (supplied.has(number) || (minima.has(minCredits) && minima.get(minCredits) !== number))
      r.reject(String(number), "Duplicate level or credit threshold.", sourcePage);
    supplied.add(number);
    minima.set(minCredits, number);
    r.compare(
      "Level",
      String(number),
      sourcePage,
      row,
      diff(row, { label, minCredits }),
      label + " · " + minCredits + " credits",
    );
  }
  const sorted = [...minima].sort((a, b) => a[1] - b[1]);
  if (sorted.some(([v], i) => i > 0 && v <= sorted[i - 1]![0]))
    r.reject("Levels", "Level credit thresholds must increase.");
  const codes = p.courses.map((c) => c.code);
  const all = await tx.course.findMany({
    where: { code: { in: [...new Set([...codes, ...p.courses.flatMap((c) => c.prerequisites)])] } },
    include: {
      prerequisites: { select: { requiredCourse: { select: { code: true } } } },
      programCourses: {
        select: {
          programId: true,
          active: true,
          mandatory: true,
          category: true,
          season: true,
          level: { select: { number: true } },
          program: { select: { facultyId: true } },
        },
      },
    },
  });
  const known = new Map(all.map((c) => [c.code, c]));
  const graph = new Map<string, string[]>();
  const edges = await tx.prerequisite.findMany({
    select: { course: { select: { code: true } }, requiredCourse: { select: { code: true } } },
  });
  for (const e of edges) {
    const a = e.course.code;
    graph.set(a, [...(graph.get(a) ?? []), e.requiredCourse.code]);
  }
  const passed = new Set<string>();
  for (const c of p.courses) {
    const { sourcePage, plan, prerequisites, ...fields } = c;
    const existing = known.get(c.code);
    if (passed.has(c.code)) r.reject(c.code, "Duplicate course code.", sourcePage);
    passed.add(c.code);
    if (!supplied.has(plan.level))
      r.reject(c.code, "The recommended level is missing from this package.", sourcePage);
    if (!root && existing && !existing.programCourses.some((l) => l.program.facultyId === scope))
      r.reject(c.code, "A shared catalog entry requires university review.", sourcePage);
    if (new Set(prerequisites).size !== prerequisites.length)
      r.reject(c.code, "Duplicate prerequisite.", sourcePage);
    if (hours(c) === 0 && plan.category !== "TRAINING" && plan.category !== "PROJECT")
      r.reject(c.code, "No teaching hours specified.", sourcePage);
    const link = existing?.programCourses.find((l) => l.programId === program?.id);
    const { level, ...spec } = plan;
    const changed = diff(link, { ...spec, active: true });
    if (link && link.level?.number !== level) changed.push("level");
    r.compare(
      "Course",
      c.code,
      sourcePage,
      existing,
      diff(existing, { ...fields, archived: false }),
      c.titleEn + " · " + c.titleAr + " · " + c.credits + " credits / " + hours(c) + " hours",
    );
    r.compare(
      "Plan link",
      c.code,
      sourcePage,
      link,
      changed,
      "Level " + level + " · " + plan.season + " · " + plan.category,
    );
    const old = existing?.prerequisites.map((e) => e.requiredCourse.code).sort() ?? [];
    const next = [...prerequisites].sort();
    r.compare(
      "Prerequisites",
      c.code,
      sourcePage,
      existing,
      existing && old.join() !== next.join() ? ["prerequisites"] : [],
      next.join(", ") || "None",
    );
    graph.set(c.code, next);
    for (const dep of prerequisites)
      if (
        !codes.includes(dep) &&
        !known
          .get(dep)
          ?.programCourses.some(
            (link) => link.active && link.programId === program?.id && !known.get(dep)?.archived,
          )
      )
        r.reject(c.code, "Missing or inactive prerequisite " + dep, sourcePage);
  }
  for (const c of p.courses) {
    const queue = [...c.prerequisites],
      seen = new Set<string>();
    while (queue.length) {
      const code = queue.pop()!;
      if (code === c.code) {
        r.reject(code, "Prerequisite cycle.", c.sourcePage);
        break;
      }
      if (seen.has(code)) continue;
      seen.add(code);
      queue.push(...(graph.get(code) ?? []));
    }
  }
  const mandatory = sum(p.courses.filter((c) => c.plan.mandatory).map((c) => c.credits));
  const electives = sum(p.courses.filter((c) => !c.plan.mandatory).map((c) => c.credits));
  const target = p.program.graduationCredits - p.program.electiveCredits;
  if (
    mandatory > target ||
    (p.coverage === "FULL" && (mandatory !== target || electives < p.program.electiveCredits))
  )
    r.reject("Credits", "Required and elective totals do not reconcile with the program.");
  const totals = {
    courses: codes.length,
    credits: sum(p.courses.map((c) => c.credits)),
    contactHours: sum(p.courses.map(hours)),
    mandatory,
    electives,
    coverage: p.coverage,
  };
  async function apply() {
    const fac = faculty ?? (await tx.faculty.create({ data: facultyData }));
    const unit = program ?? (await tx.program.create({ data: { ...programData, facultyId: fac.id } }));
    const levelIds = new Map([...levels].map(([key, l]) => [key, l.id]));
    for (const { sourcePage, ...l } of p.levels)
      if (!levelIds.has(l.number))
        levelIds.set(l.number, (await tx.level.create({ data: { ...l, programId: unit.id } })).id);
    const ids = new Map(all.map((c) => [c.code, c.id]));
    for (const { sourcePage, plan, prerequisites, ...c } of p.courses) {
      if (!ids.has(c.code)) ids.set(c.code, (await tx.course.create({ data: c })).id);
      if (!known.get(c.code)?.programCourses.some((l) => l.programId === unit.id)) {
        const { level, ...spec } = plan;
        await tx.programCourse.create({
          data: { ...spec, programId: unit.id, courseId: ids.get(c.code)!, levelId: levelIds.get(level)! },
        });
      }
    }
    const links = p.courses
      .filter((c) => !known.has(c.code))
      .flatMap((c) =>
        c.prerequisites.map((dep) => ({ courseId: ids.get(c.code)!, requiredCourseId: ids.get(dep)! })),
      );
    if (links.length) await tx.prerequisite.createMany({ data: links });
    return unit.id;
  }
  return { programId: program?.id, apply, totals };
}
