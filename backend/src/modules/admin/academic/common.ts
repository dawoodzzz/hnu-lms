import { z } from "zod";
import type { Transaction } from "../../../db.ts";
import type { Principal } from "../../auth/access.ts";
import { ApiError, forbidden, uuid } from "../../../http.ts";
export type Scope = { tx: Transaction; actor: Principal; facultyId: string; root: boolean };
export const key = uuid.optional();
export const text = z.string().trim().min(1).max(140);
export const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._-]{0,23}$/);
export const amount = z.number().min(0).max(9999).multipleOf(0.01);
export const count = z.number().int().min(1).max(100000);
export const season = z.enum(["FALL", "SPRING", "SUMMER"]);
export const distinct = z
  .array(uuid)
  .max(200)
  .refine((a) => new Set(a).size === a.length);
export function requireRoot(s: Scope) {
  if (!s.root) throw forbidden();
}
export function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new ApiError(409, reason);
}
export async function program(s: Scope, id: string) {
  return s.tx.program.findFirstOrThrow({ where: { id, facultyId: s.facultyId, active: true } });
}
export async function staff(s: Scope, ids: string[], role: "TA" | "DOCTOR") {
  if (!ids.length) return;
  const n = await s.tx.user.count({ where: { facultyId: s.facultyId, state: "ACTIVE", role, id: { in: ids } } });
  check(n === ids.length, "Select active staff with the correct role in this faculty.");
}
export async function localTerm(s: Scope, id: string) {
  return s.tx.facultyTerm.findFirstOrThrow({
    where: { id, facultyId: s.facultyId, archived: false, term: { archived: false } },
    include: { term: true },
  });
}
export async function editableCourse(s: Scope, id: string) {
  const row = await s.tx.course.findFirstOrThrow({
    where: { id, ...(!s.root ? { programCourses: { some: { program: { facultyId: s.facultyId } } } } : {}) },
    include: {
      programCourses: { select: { program: { select: { facultyId: true } } } },
      offerings: { select: { state: true, facultyTerm: { select: { facultyId: true } } } },
    },
  });
  if (
    !s.root &&
    (row.programCourses.some((v) => v.program.facultyId !== s.facultyId) ||
      row.offerings.some((v) => v.facultyTerm.facultyId !== s.facultyId))
  )
    throw forbidden();
  return row;
}
