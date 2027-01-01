import type { Transaction } from "../../../db.ts";
import { check } from "./common.ts";

export async function requireTeachingSchedule(tx: Transaction, id: string) {
  const g = await tx.offering.findUniqueOrThrow({
    where: { id },
    select: {
      state: true,
      doctor: { select: { state: true, role: true } },
      meetings: { where: { sectionId: null, kind: { not: "EXAM" } }, select: { id: true } },
      sections: {
        select: {
          sectionCode: true,
          meetings: { where: { kind: { not: "EXAM" } }, select: { id: true } },
          assistants: { where: { ta: { role: "TA", state: "ACTIVE" } }, select: { taId: true } },
        },
      },
    },
  });
  if (g.state !== "OPEN") return;
  check(
    g.doctor.role === "DOCTOR" && g.doctor.state === "ACTIVE",
    "Assign an active doctor before opening this group.",
  );
  check(g.meetings.length, "Save as draft and add a group meeting before opening registration.");
  for (const s of g.sections) {
    check(s.assistants.length, "Assign an active teaching assistant to section " + s.sectionCode + ".");
    check(s.meetings.length, "Add a meeting for section " + s.sectionCode + " before opening registration.");
  }
}
