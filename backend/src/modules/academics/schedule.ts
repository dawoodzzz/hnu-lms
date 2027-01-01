import type { Database } from "../../db.ts";
import type { ScheduleItem } from "../../contracts/api.ts";

// Prisma wraps PostgreSQL TIME in a Date. Its UTC fields already hold campus
// clock time, so converting this placeholder instant to Cairo would shift it.
export function campusTime(value: Date) {
  return value.toISOString().slice(11, 19);
}

const meeting = {
  id: true, room: true, weekday: true, startsAt: true, endsAt: true, kind: true,
} as const;

export async function studentSchedule(db: Database, userId: string, termId: string): Promise<ScheduleItem[]> {
  // Start from the authenticated student's term. A missing term is distinct
  // from a valid term that has no confirmed meetings.
  const record = await db.studentTerm.findFirstOrThrow({
    where: { termId, student: { userId } },
    select: {
      enrollments: {
        where: {
          status: "ENROLLED",
          offering: { facultyTerm: { termId }, state: { in: ["OPEN", "CLOSED"] } },
        },
        select: {
          course: { select: { code: true, titleEn: true, titleAr: true } },
          offering: { select: {
            id: true, code: true,
            meetings: { where: { sectionId: null }, select: meeting },
          } },
          // Use the enrollment's actual section, including a retake or reassignment.
          section: { select: {
            id: true, groupCode: true, sectionCode: true, meetings: { select: meeting },
            assistants: {
              where: { ta: { state: "ACTIVE" } },
              select: { ta: { select: { nameEn: true } } },
              orderBy: { ta: { nameEn: "asc" } },
            },
          } },
        },
      },
    },
  });

  const items: ScheduleItem[] = [];
  for (const { course, offering, section } of record.enrollments) {
    const common = { termId, course, offeringId: offering.id, offeringCode: offering.code };
    const add = (slot: (typeof offering.meetings)[number], assigned: ScheduleItem["section"]) => {
      items.push({
        ...common, ...slot, startsAt: campusTime(slot.startsAt), endsAt: campusTime(slot.endsAt),
        sectionId: assigned?.id ?? null, section: assigned,
      });
    };
    for (const slot of offering.meetings) add(slot, null);
    if (section) {
      const { meetings, assistants, ...assigned } = section;
      const assistantNames = assistants.map(({ ta }) => ta.nameEn);
      for (const slot of meetings) add(slot, { ...assigned, assistantNames });
    }
  }
  return items.sort((a, b) => a.weekday - b.weekday || a.startsAt.localeCompare(b.startsAt)
    || a.endsAt.localeCompare(b.endsAt) || a.id.localeCompare(b.id));
}
