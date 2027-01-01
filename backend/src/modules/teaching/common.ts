import type { Database, Transaction } from "../../db.ts";
import type { Prisma, Offering } from "../../generated/prisma/client.ts";
import { ApiError, notFound } from "../../http.ts";
import {
  offeringScope,
  sectionScope,
  facultyScope,
  type Principal,
} from "../auth/access.ts";
import { lockAcademicWrite } from "../registration/common.ts";

export function requireRule(ok: unknown, why: string): asserts ok {
  if (!ok) throw new ApiError(409, why);
}
export const nowCairo = (d = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Cairo" }).format(d);
export function memberScope(actor: Principal): Prisma.EnrollmentWhereInput {
  return {
    status: { in: ["ENROLLED", "COMPLETED"] },
    ...(actor.role === "STUDENT"
      ? { studentTerm: { student: { userId: actor.id } } }
      : {}),
    ...(actor.role === "TA" ? { section: { is: sectionScope(actor) } } : {}),
    ...(actor.role === "FACULTY_ADMIN"
      ? {
          studentTerm: {
            student: { currentProgram: { facultyId: facultyScope(actor) } },
          },
        }
      : {}),
  };
}
export async function group(
  tx: Transaction,
  actor: Principal,
  id: string,
  write = false,
) {
  const row = await tx.offering.findFirstOrThrow({
    where: { id, ...offeringScope(actor) },
    include: { facultyTerm: { include: { term: true } } },
  });
  if (write)
    requireRule(
      row.state === "OPEN" &&
        !row.facultyTerm.archived &&
        !row.facultyTerm.term.archived,
      "This teaching group is read-only.",
    );
  return row;
}
export function mutate<T>(
  db: Database,
  actor: Principal,
  id: string,
  fn: (tx: Transaction, g: Offering) => Promise<T>,
) {
  return db.$transaction(
    async (tx) => {
      await lockAcademicWrite(tx, true);
      await tx.$queryRaw`SELECT id FROM offerings WHERE id=${id}::uuid FOR UPDATE`;
      return fn(tx, await group(tx, actor, id, true));
    },
    { timeout: 20000 },
  );
}
export async function student(
  tx: Transaction,
  actor: Principal,
  offeringId: string,
) {
  const row = await tx.enrollment.findFirst({
    where: {
      offeringId,
      status: "ENROLLED",
      studentTerm: { student: { userId: actor.id } },
    },
    select: { id: true, sectionId: true },
  });
  if (!row) throw notFound();
  return row;
}
// A null section is a group-wide item. Always combine this with offeringScope/group.
export function audience(actor: Principal) {
  return actor.role === "TA" || actor.role === "STUDENT"
    ? { OR: [{ sectionId: null }, { section: { is: sectionScope(actor) } }] }
    : {};
}
export function activityScope(actor: Principal) {
  return {
    ...audience(actor),
    ...(actor.role === "DOCTOR"
      ? {}
      : {
          AND: [
            {
              OR: [
                { publishedAt: { lte: new Date() } },
                ...(actor.role === "TA"
                  ? [{ createdBy: actor.id, sectionId: { not: null } }]
                  : []),
              ],
            },
          ],
        }),
  };
}
export async function targetSection(
  tx: Transaction,
  actor: Principal,
  offeringId: string,
  sectionId?: string | null,
) {
  if (!sectionId && actor.role === "DOCTOR") return null;
  requireRule(sectionId, "Select an assigned section.");
  const section = await tx.section.findFirstOrThrow({
    where: { id: sectionId, offeringId, ...sectionScope(actor) },
    select: { id: true },
  });
  return section.id;
}
export const taskInclude = {
  questions: { orderBy: { position: "asc" } },
} as const;
export const resultInclude = {
  answers: true,
  submissions: { orderBy: { version: "desc" } },
} as const;
export type Task = Prisma.AssessmentGetPayload<{ include: typeof taskInclude }>;
export type Result = Prisma.AssessmentResultGetPayload<{
  include: typeof resultInclude;
}>;
export async function taskFor(
  tx: Transaction,
  offeringId: string,
  id: string,
  actor: Principal,
) {
  return tx.assessment.findFirstOrThrow({
    where: {
      offeringId,
      id,
      ...audience(actor),
      publishedAt: { lte: new Date() },
    },
    include: taskInclude,
  });
}
export const isWork = (task: Task) =>
  !!task.opensAt && ["PROJECT", "ASSIGNMENT"].includes(task.kind);
export function checkOpen(t: Task, now: Date) {
  requireRule(
    t.opensAt && t.closesAt && t.opensAt <= now && now < t.closesAt,
    "This activity is outside the submission window.",
  );
}
export const rosterStudent = {
  select: {
    student: {
      select: {
        studentNo: true,
        user: { select: { nameEn: true } },
        currentProgram: { select: { id: true, name: true } },
      },
    },
  },
} as const;
