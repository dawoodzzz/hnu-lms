import { z } from "zod";
import { defaultBands } from "./scale.ts";
import { uuid, notFound } from "../../../http.ts";
import {
  amount,
  check,
  code,
  distinct,
  editableCourse,
  key,
  program,
  requireRoot,
  season,
  text,
  type Scope,
} from "./common.ts";

const calendar = z.strictObject({
  id: key,
  startYear: z.number().int().min(1900).max(2200),
  season,
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
});
const instant = z.iso.datetime({ local: true, precision: -1 }).refine((v) => v.length === 16);
const policy = z.strictObject({
  termId: uuid,
  registerFrom: instant,
  registerUntil: instant,
  addDropFrom: instant,
  addDropUntil: instant,
  lateUntil: instant.nullable(),
  withdrawUntil: instant,
  lowCutoff: amount.max(4),
  highCutoff: amount.max(4),
  lowLimit: amount,
  standardLimit: amount,
  highLimit: amount,
  entrantLimit: amount.nullable(),
  allowImprovement: z.boolean(),
  scaleVersion: z.number().int().min(1).max(32767),
});
const course = z.strictObject({
  id: key,
  code,
  titleEn: text,
  titleAr: text.nullable(),
  credits: amount,
  lectureHours: amount,
  tutorialHours: amount,
  labHours: amount,
  workshopHours: amount,
  programId: key,
  requiredIds: distinct.optional(),
});
const plan = z.strictObject({
  programId: uuid,
  courseId: uuid,
  levelId: uuid.nullable(),
  season: season.nullable(),
  category: z.enum(["UNIVERSITY", "GENERAL", "FACULTY", "SPECIALIZATION", "PROJECT", "TRAINING"]),
  mandatory: z.boolean(),
  active: z.boolean(),
});

async function prerequisites(s: Scope, id: string, ids: string[]) {
  const { tx, facultyId, root } = s;
  // A local edit must retain prerequisite edges that only the university can manage.
  if (!root) {
    const outside = await tx.prerequisite.findMany({
      where: {
        courseId: id,
        requiredCourse: { programCourses: { none: { program: { facultyId }, active: true } } },
      },
      select: { requiredCourseId: true },
    });
    const protectedIds = new Set(outside.map((row) => row.requiredCourseId));
    ids = ids.filter((v) => !protectedIds.has(v));
    const allowed = await tx.course.count({
      where: {
        id: { in: ids },
        archived: false,
        programCourses: { some: { program: { facultyId }, active: true } },
      },
    });
    check(allowed === ids.length, "Choose available prerequisites from this faculty.");
    ids.push(...protectedIds);
  }
  const available = await tx.course.count({ where: { id: { in: ids }, archived: false } });
  check(available === ids.length, "Choose available prerequisites from the catalog.");
  const edges = await tx.prerequisite.findMany({ select: { courseId: true, requiredCourseId: true } });
  const graph = new Map<string, string[]>();
  for (const e of edges) {
    const list = graph.get(e.courseId) ?? [];
    list.push(e.requiredCourseId);
    graph.set(e.courseId, list);
  }
  const queue = [...ids],
    seen = new Set<string>();
  while (queue.length) {
    const next = queue.pop()!;
    check(next !== id, "These prerequisites would form a cycle.");
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...(graph.get(next) ?? []));
  }
  await tx.prerequisite.deleteMany({ where: { courseId: id, requiredCourseId: { notIn: ids } } });
  if (ids.length)
    await tx.prerequisite.createMany({
      data: ids.map((requiredCourseId) => ({ courseId: id, requiredCourseId })),
      skipDuplicates: true,
    });
}
export async function catalog(s: Scope, action: string, body: unknown) {
  const { tx, facultyId, root } = s;
  switch (action) {
    case "terms": {
      requireRoot(s);
      const { id, startYear, season, startsOn, endsOn } = calendar.parse(body);
      check(startsOn < endsOn, "End date must follow the start date.");
      check(
        +startsOn.slice(0, 4) === startYear + (season === "FALL" ? 0 : 1),
        "Use the academic start year. Spring and summer begin in the following calendar year.",
      );
      const data = { startYear, season, startsOn: new Date(startsOn), endsOn: new Date(endsOn) };
      if (id) {
        const prev = await tx.term.findFirstOrThrow({
          where: { id, archived: false },
          include: { _count: { select: { facultyTerms: true } } },
        });
        if (prev._count.facultyTerms)
          check(
            prev.startYear === startYear &&
              prev.season === season &&
              +prev.startsOn === +data.startsOn &&
              +prev.endsOn === +data.endsOn,
            "The calendar is locked after a faculty has configured this term.",
          );
        return tx.term.update({ where: { id }, data });
      }
      return tx.term.create({ data });
    }
    case "scales": {
      const numeric = defaultBands(facultyId).filter((b) => b.minPct !== null);
      const treatment = z.enum(["PENDING","EXCLUDE","COUNT"]);
      const settings = Array.isArray(body) ? { bands: body, DE: "PENDING" as const, Abs: "PENDING" as const } :
        z.strictObject({ bands: z.array(z.unknown()), DE: treatment, Abs: treatment }).parse(body);
      const bands = z
        .array(z.strictObject({ code: text, minPct: amount.max(100), points: amount.max(4) }))
        .length(numeric.length)
        .parse(settings.bands);
      const newest = await tx.gradeBand.aggregate({ where: { facultyId }, _max: { version: true } });
      const version = (newest._max.version ?? 0) + 1;
      check(version <= 32767, "Invalid grade scale version.");
      for (const [i, b] of bands.entries()) {
        const previous = bands[i - 1];
        check(
          b.code === numeric[i]?.code &&
            (!previous || (previous.minPct > b.minPct && previous.points >= b.points)),
          "Keep the grade order, strictly decreasing thresholds and nonincreasing points.",
        );
        check(
          b.code === "F" ? b.minPct === 0 && b.points === 0 : b.minPct > 0 && b.points > 0,
          "Failing grades require zero points and a zero threshold.",
        );
      }
      const rows = defaultBands(facultyId).map((b, i) => {
        const mode=b.code==="DE"||b.code==="Abs"?settings[b.code]:b.code==="W"?"EXCLUDE" as const:b.gpaMode;
        return { ...b, ...bands[i], version, gpaMode:mode, passes:b.minPct===null&&mode==="COUNT"?false:b.passes };
      });
      await tx.gradeBand.createMany({ data: rows });
      return tx.gradeBand.findFirstOrThrow({ where: { facultyId, version }, select: { id: true } });
    }
    case "policies": {
      const input = policy.parse(body);
      const term = await tx.term.findFirstOrThrow({ where: { id: input.termId, archived: false } });
      const {
        termId,
        registerFrom,
        registerUntil,
        addDropFrom,
        addDropUntil,
        lateUntil,
        withdrawUntil,
        ...limits
      } = input;
      const times = [registerFrom, registerUntil, addDropFrom, addDropUntil, withdrawUntil, lateUntil];
      // Local input uses the campus time zone even on a browser abroad. Reject nonexistent clock times.
      const dates = await tx.$queryRaw<{ n: number; stamp: Date; local: string }[]>`
        SELECT n::int, t::timestamp AT TIME ZONE 'Africa/Cairo' AS stamp,
        to_char((t::timestamp AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD"T"HH24:MI') AS local
        FROM unnest(${times}::text[]) WITH ORDINALITY AS slots(t,n) ORDER BY n`;
      check(
        dates.every((r, i) => r.local === times[i]),
        "Choose valid Cairo times, including daylight saving changes.",
      );
      const [a, b, c, d, e, f] = dates.map((r) => r.stamp);
      check(
        a &&
          b &&
          c &&
          d &&
          e &&
          a < b &&
          c < d &&
          a <= c &&
          b <= e &&
          d <= e &&
          (!f || (b < f && f <= e)) &&
          withdrawUntil.slice(0, 10) <= term.endsOn.toISOString().slice(0, 10),
        "Check the registration, add/drop, late and withdrawal dates.",
      );
      check(
        limits.lowCutoff < limits.highCutoff &&
          limits.lowLimit <= limits.standardLimit &&
          limits.standardLimit <= limits.highLimit,
        "Check GPA cutoffs and credit limits.",
      );
      const data = {
        ...limits,
        registerFrom: a,
        registerUntil: b,
        addDropFrom: c,
        addDropUntil: d,
        withdrawUntil: e,
        lateUntil: f ?? null,
      };
      const existing = await tx.facultyTerm.findUnique({
        where: { facultyId_termId: { facultyId, termId } },
      });
      if (!(await tx.gradeBand.count({ where: { facultyId, version: limits.scaleVersion } }))) {
        check(
          limits.scaleVersion === 1 && !(await tx.gradeBand.count({ where: { facultyId } })),
          "Select an existing grade scale for this faculty.",
        );
        await tx.gradeBand.createMany({ data: defaultBands(facultyId) });
      }
      if (existing) {
        check(!existing.archived, "Restore this faculty term first.");
        if(existing.registerFrom<=new Date()||existing.extensionUntil){
          const changed=([ "registerFrom","registerUntil","lateUntil","addDropFrom","addDropUntil","withdrawUntil" ] as const)
            .some(field=>Math.floor(+(existing[field]??0)/60000)!==Math.floor(+(data[field]??0)/60000));
          check(!changed,"Registration dates are locked. Use the documented extension in Readiness.");
          for(const field of ["registerFrom","registerUntil","addDropFrom","addDropUntil","withdrawUntil"] as const)data[field]=existing[field];
          data.lateUntil=existing.lateUntil;
        }
        check(!existing.closedAt,"A closed term cannot be edited.");
        if (existing.scaleVersion !== limits.scaleVersion)
          check(
            !(await tx.studentTerm.count({ where: { facultyTermId: existing.id } })),
            "The grade scale is locked once students have been assigned.",
          );
        return tx.facultyTerm.update({ where: { id: existing.id }, data });
      }
      return tx.facultyTerm.create({ data: { facultyId, termId, ...data } });
    }
    case "levels": {
      const { id, programId, ...data } = z
        .strictObject({
          id: key,
          programId: uuid,
          label: text,
          number: z.number().int().min(0).max(99),
          minCredits: amount,
        })
        .parse(body);
      await program(s, programId);
      check(
        !(await tx.level.count({
          where: {
            programId,
            id: id ? { not: id } : undefined,
            OR: [{ number: data.number }, { minCredits: data.minCredits }],
          },
        })),
        "Level numbers and minimum credit thresholds must be unique within a program.",
      );
      return id
        ? tx.level.update({ where: { id, programId }, data })
        : tx.level.create({ data: { programId, ...data } });
    }
    case "courses": {
      const { id, programId, requiredIds, ...data } = course.parse(body);
      if (id) {
        const existing = await editableCourse(s, id);
        check(!existing.archived, "Restore this course first.");
        if (
          existing.offerings.some((o) => o.state !== "DRAFT") ||
          (await tx.priorAttempt.count({ where: { courseId: id } }))
        )
          check(
            existing.credits.equals(data.credits) && existing.code === data.code,
            "Published courses retain their code and credit hours.",
          );
        await tx.course.update({ where: { id }, data });
        if (requiredIds) await prerequisites(s, id, requiredIds);
        return { id };
      }
      check(programId, "Choose a program for the new course.");
      await program(s, programId);
      const created = await tx.course.create({
        data: {
          ...data,
          programCourses: { create: { programId, category: "SPECIALIZATION", mandatory: true } },
        },
      });
      if (requiredIds?.length) await prerequisites(s, created.id, requiredIds);
      return created;
    }
    case "plans": {
      const { courseId, programId, ...data } = plan.parse(body);
      await program(s, programId);
      await tx.course.findFirstOrThrow({
        where: {
          id: courseId,
          archived: false,
          ...(!root ? { programCourses: { some: { program: { facultyId } } } } : {}),
        },
      });
      if (data.levelId) await tx.level.findFirstOrThrow({ where: { id: data.levelId, programId } });
      if (!data.active) {
        await tx.programCourse.findFirstOrThrow({ where: { programId, courseId } });
        const others = await tx.programCourse.count({
          where: { courseId, programId: { not: programId }, program: { facultyId }, active: true },
        });
        if (!others)
          check(
            !(await tx.offering.count({
              where: { courseId, facultyTerm: { facultyId }, state: { in: ["DRAFT", "OPEN"] } },
            })),
            "Close active groups before retiring the last plan link.",
          );
      }
      return tx.programCourse.upsert({
        where: { programId_courseId: { programId, courseId } },
        create: { programId, courseId, ...data },
        update: data,
      });
    }
    case "archive": {
      const { id, entity, archived } = z
        .strictObject({ id: uuid, entity: z.enum(["course", "term", "facultyTerm"]), archived: z.boolean() })
        .parse(body);
      if (entity === "course") {
        await editableCourse(s, id);
        if (archived)
          check(
            !(await tx.prerequisite.count({ where: { requiredCourseId: id, course: { archived: false } } })),
            "This course is still required by an active course.",
          );
        else
          check(
            !(await tx.prerequisite.count({ where: { courseId: id, requiredCourse: { archived: true } } })),
            "Restore prerequisites first.",
          );
        await tx.course.update({ where: { id }, data: { archived } });
      } else if (entity === "term") {
        requireRoot(s);
        await tx.term.update({ where: { id }, data: { archived } });
      } else {
        await tx.facultyTerm.update({
          where: { id, facultyId, closedAt:null, term: { archived: false } },
          data: { archived },
        });
      }
      if (archived)
        await tx.offering.updateMany({
          where: {
            state: { in: ["OPEN", "DRAFT"] },
            ...(entity === "term"
              ? { facultyTerm: { termId: id } }
              : entity === "course"
                ? { courseId: id }
                : { facultyTermId: id }),
          },
          data: { state: "CLOSED" },
        });
      return { id };
    }
    default:
      throw notFound();
  }
}
