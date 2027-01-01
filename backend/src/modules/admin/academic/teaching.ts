import { notice } from "../../registration/notices.ts";
import { requireTeachingSchedule } from "./readiness.ts";
import { z } from "zod";
import { audit } from "../../../db.ts";
import { uuid, notFound } from "../../../http.ts";
import { evaluate } from "../../registration/preview.ts";
import { logRegistration } from "../../registration/requests.ts";
import { code, check, count, distinct, key, localTerm, program, staff, text, type Scope } from "./common.ts";

const group = z.strictObject({
  id: key,
  courseId: uuid,
  facultyTermId: uuid,
  doctorId: uuid,
  code,
  capacity: count,
  state: z.enum(["DRAFT", "OPEN", "CLOSED", "CANCELLED"]),
});
const section = z.strictObject({
  id: key,
  offeringId: uuid,
  programId: uuid.nullable(),
  sectionCode: code,
  capacity: count,
  taIds: distinct,
});
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const meeting = z.strictObject({
  id: key,
  offeringId: uuid,
  sectionId: uuid.nullable(),
  weekday: z.number().int().min(1).max(7),
  kind: z.enum(["LECTURE", "TUTORIAL", "LAB", "WORKSHOP", "EXAM"]),
  room: text,
  startsAt: clock,
  endsAt: clock,
});
const placement = z.strictObject({
  studentIds: distinct,
  facultyTermId: uuid,
  levelId: uuid,
  advisorId: uuid.nullable(),
  standing: z.enum(["GOOD", "PROBATION"]),
  groupCode: code.nullable(),
  sectionCode: code.nullable(),
  overrideReason: z.string().trim().min(1).max(250).nullable(),
});
const toTime = (v: string) => new Date("1970-01-01T" + v + ":00Z");
async function ownedGroup(s: Scope, id: string) {
  return s.tx.offering.findFirstOrThrow({
    where: {
      id,
      course: { archived: false },
      facultyTerm: { facultyId: s.facultyId, archived: false, term: { archived: false } },
    },
  });
}
async function editableGroup(s: Scope, id: string) {
  const row = await ownedGroup(s, id);
  check(["OPEN", "DRAFT"].includes(row.state), "Reopen the group before changing its schedule.");
  return row;
}

// Run after a proposed change in the same transaction. Reject only conflicts affecting that change.
async function validateSlots(
  s: Scope,
  offeringId: string,
  filter: { id?: string; sectionId?: string | null },
) {
  const { tx } = s;
  const slots = await tx.meeting.findMany({
    where: { offeringId, ...filter },
    include: {
      offering: { select: { doctorId: true, facultyTerm: { select: { term: true } } } },
      section: { select: { assistants: { select: { taId: true } } } },
    },
  });
  for (const m of slots) {
    const term = m.offering.facultyTerm.term;
    const overlaps = await tx.meeting.findMany({
      where: {
        id: { not: m.id },
        weekday: m.weekday,
        startsAt: { lt: m.endsAt },
        endsAt: { gt: m.startsAt },
        offering: {
          OR: [
            { state: { in: ["DRAFT", "OPEN"] } },
            { state: "CLOSED", enrollments: { some: { status: "ENROLLED" } } },
          ],
          facultyTerm: {
            archived: false,
            term: { archived: false, startsOn: { lte: term.endsOn }, endsOn: { gte: term.startsOn } },
          },
        },
      },
      select: {
        room: true,
        offeringId: true,
        sectionId: true,
        offering: { select: { doctorId: true } },
        section: { select: { assistants: { select: { taId: true } } } },
      },
    });
    const ids = new Set(m.section?.assistants.map((a) => a.taId));
    for (const other of overlaps) {
      check(
        other.room.trim().toLowerCase() !== m.room.trim().toLowerCase(),
        "The room is already booked at that time.",
      );
      check(
        other.offeringId !== offeringId ||
          !!(other.sectionId && m.sectionId && m.sectionId !== other.sectionId),
        "Overlapping sessions for this group or section.",
      );
      check(
        m.sectionId || other.sectionId || other.offering.doctorId !== m.offering.doctorId,
        "The doctor is already teaching at that time.",
      );
      check(
        !other.section?.assistants.some((a) => ids.has(a.taId)),
        "A teaching assistant is already assigned at that time.",
      );
    }
    if (!overlaps.length) continue;
    const members = await tx.enrollment.findMany({
      where: { offeringId, sectionId: m.sectionId ?? undefined, status: "ENROLLED" },
      select: { studentTermId: true },
    });
    if (members.length)
      check(
        !(await tx.enrollment.count({
          where: {
            status: "ENROLLED",
            studentTermId: { in: members.map((v) => v.studentTermId) },
            OR: overlaps.map((v) => ({ offeringId: v.offeringId, sectionId: v.sectionId ?? undefined })),
          },
        })),
        "This time conflicts with an enrolled student's timetable.",
      );
  }
}
export async function teaching(s: Scope, action: string, body: unknown) {
  const { tx, facultyId } = s;
  switch (action) {
    case "groups": {
      const { id, ...input } = group.parse(body);
      await localTerm(s, input.facultyTermId);
      await staff(s, [input.doctorId], "DOCTOR");
      await tx.course.findFirstOrThrow({
        where: {
          id: input.courseId,
          archived: false,
          programCourses: { some: { active: true, program: { facultyId, active: true } } },
        },
      });
      if (!id) {
        check(input.state === "DRAFT", "Create a draft group, then add meetings before opening it.");
        return tx.offering.create({ data: input });
      }
      const old = await ownedGroup(s, id);
      check(
        old.courseId === input.courseId && old.facultyTermId === input.facultyTermId,
        "A group cannot move to another course or term.",
      );
      const seats = await tx.enrollment.count({ where: { offeringId: id, status: "ENROLLED" } });
      check(input.capacity >= seats, "Capacity cannot be below current enrollment.");
      check(
        !(await tx.section.count({ where: { offeringId: id, capacity: { gt: input.capacity } } })),
        "A section would exceed the group capacity.",
      );
      if (input.code !== old.code)
        check(
          !(await tx.enrollment.count({ where: { offeringId: id } })) &&
            !(await tx.section.count({ where: { offeringId: id } })),
          "A group with sections or registrations retains its code.",
        );
      if (input.state === "DRAFT" || input.state === "CANCELLED")
        check(!seats, "Close the group to preserve active registrations.");
      const row = await tx.offering.update({ where: { id }, data: input });
      if (
        ["OPEN", "DRAFT"].includes(input.state) &&
        (!["OPEN", "DRAFT"].includes(old.state) || input.doctorId !== old.doctorId)
      )
        await validateSlots(s, id, {});
      await requireTeachingSchedule(tx, id);
      return row;
    }
    case "sections": {
      const { id, taIds, ...input } = section.parse(body);
      const g = await editableGroup(s, input.offeringId);
      check(input.capacity <= g.capacity, "Section capacity cannot exceed group capacity.");
      await staff(s, taIds, "TA");
      if (input.programId) {
        await program(s, input.programId);
        await tx.programCourse.findFirstOrThrow({
          where: { programId: input.programId, courseId: g.courseId, active: true },
        });
      }
      const data = { ...input, groupCode: g.code };
      if (id) {
        const old = await tx.section.findFirstOrThrow({ where: { id, offeringId: g.id } });
        const enrolled = await tx.enrollment.count({ where: { sectionId: id, status: "ENROLLED" } });
        check(input.capacity >= enrolled, "Section capacity cannot be below current enrollment.");
        if (old.programId !== input.programId || old.sectionCode !== input.sectionCode)
          check(
            !(await tx.enrollment.count({ where: { sectionId: id } })),
            "A section with registrations retains its code and program.",
          );
      }
      check(
        !(await tx.section.count({
          where: {
            id: id ? { not: id } : undefined,
            offeringId: g.id,
            groupCode: g.code,
            sectionCode: input.sectionCode,
            ...(input.programId ? { OR: [{ programId: null }, { programId: input.programId }] } : {}),
          },
        })),
        "A matching section already exists.",
      );
      const row = id ? await tx.section.update({ where: { id }, data }) : await tx.section.create({ data });
      await tx.sectionTa.deleteMany({ where: { sectionId: row.id, taId: { notIn: taIds } } });
      if (taIds.length)
        await tx.sectionTa.createMany({
          data: taIds.map((taId) => ({ sectionId: row.id, taId })),
          skipDuplicates: true,
        });
      await validateSlots(s, g.id, { sectionId: row.id });
      await requireTeachingSchedule(tx, g.id);
      return row;
    }
    case "meetings": {
      const { id, startsAt, endsAt, ...input } = meeting.parse(body);
      const g = await editableGroup(s, input.offeringId);
      check(startsAt < endsAt, "End time must follow start time.");
      if (input.sectionId)
        await tx.section.findFirstOrThrow({ where: { id: input.sectionId, offeringId: g.id } });
      if (id)
        await tx.meeting.findFirstOrThrow({ where: { id, offeringId: g.id, attendance: { none: {} }, sessions: { none: {} } } });
      const data = {
        ...input,
        room: input.room.replace(/\s+/g, " "),
        startsAt: toTime(startsAt),
        endsAt: toTime(endsAt),
      };
      const row = id ? await tx.meeting.update({ where: { id }, data }) : await tx.meeting.create({ data });
      await validateSlots(s, g.id, { id: row.id });
      await requireTeachingSchedule(tx, g.id);
      return row;
    }
    case "remove-meeting": {
      const { id, offeringId } = z.strictObject({ id: uuid, offeringId: uuid }).parse(body);
      await editableGroup(s, offeringId);
      const removed = await tx.meeting.delete({ where: { id, offeringId, attendance: { none: {} }, sessions: { none: {} } } });
      await requireTeachingSchedule(tx, offeringId);
      return removed;
    }
    case "placements": {
      const { studentIds, facultyTermId, ...data } = placement.parse(body);
      const ft = await localTerm(s, facultyTermId);
      check(studentIds.length > 0, "Choose one or more students.");
      check(!!data.groupCode === !!data.sectionCode, "Provide both default codes or leave both empty.");
      const level = await tx.level.findFirstOrThrow({
        where: { id: data.levelId, program: { facultyId, active: true } },
      });
      if (data.advisorId) await staff(s, [data.advisorId], "DOCTOR");
      const n = await tx.student.count({
        where: {
          id: { in: studentIds },
          currentProgramId: level.programId,
          status: "ACTIVE",
          admissionYear: { lte: ft.term.startYear },
          user: { state: { not: "DISABLED" } },
        },
      });
      check(
        n === studentIds.length,
        "All students must be active, admitted by this year and in the selected level's program.",
      );
      const old = await tx.studentTerm.findMany({
        where: { termId: ft.termId, studentId: { in: studentIds } },
      });
      const ids = [];
      for (const studentId of studentIds) {
        const prev = old.find((p) => p.studentId === studentId);
        if (prev) {
          check(prev.facultyTermId === facultyTermId, "Cannot reassign another faculty's term record.");
          check(studentIds.length === 1, "Assign existing records individually to protect previous choices.");
          if (prev.groupCode !== data.groupCode || prev.sectionCode !== data.sectionCode)
            check(data.overrideReason, "Provide a reason for changing the default group or section.");
          else data.overrideReason = prev.overrideReason;
        }
        const row = prev
          ? await tx.studentTerm.update({ where: { id: prev.id }, data })
          : await tx.studentTerm.create({ data: { ...data, studentId, termId: ft.termId, facultyTermId } });
        await audit(
          tx,
          s.actor.id,
          prev ? "edit_student_term" : "assign_student_term",
          row.id,
          "student_term",
          data.overrideReason ?? undefined,
        );
        ids.push(row.id);
      }
      return { id: ids[0]!, count: ids.length };
    }
    case "enroll": {
      const { studentTermId, offeringId } = z
        .strictObject({ studentTermId: uuid, offeringId: uuid })
        .parse(body);
      const st = await tx.studentTerm.findFirstOrThrow({
        where: {
          id: studentTermId,
          facultyTerm: { facultyId },
          student: { currentProgram: { facultyId }, user: { state: "ACTIVE" } },
        },
        include: { student: true },
      });
      // The student's active plan may include a course delivered by another faculty.
      const preview = await evaluate(tx, st.student.userId, st.termId, offeringId, new Date());
      const item = preview.offerings[0]!;
      check(item.eligible, item.reasons.map((r) => r.message).join(" "));
      const g = await tx.offering.findUniqueOrThrow({
        where: { id: offeringId },
        select: { courseId: true },
      });
      const now = new Date();
      const enrollment = await tx.enrollment.create({
        data: {
          studentTermId,
          offeringId,
          courseId: g.courseId,
          credits: item.course.credits,
          status: "ENROLLED",
          requestedAt: now,
          registeredAt: now,
          sectionId: item.section?.id ?? null,
        },
      });
      await logRegistration(tx, s.actor.id, enrollment.id, "manual_enrollment", "ENROLLED");
      await notice(tx,enrollment.id,enrollment.id,"ENROLLED","Registered by your faculty.");
      return enrollment;
    }
    default:
      throw notFound();
  }
}
