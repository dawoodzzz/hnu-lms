import type { Prisma } from "../../generated/prisma/client.ts";
import type { Database, Transaction } from "../../db.ts";
import { ApiError } from "../../http.ts";
import { facultyScope, type Principal } from "../auth/access.ts";

export function scope(
  actor: Principal,
  requested?: string,
): Prisma.EnrollmentWhereInput {
  const facultyId = facultyScope(actor, requested);
  return facultyId
    ? {
        studentTerm: {
          facultyTerm: { facultyId },
          student: { currentProgram: { facultyId } },
        },
      }
    : {};
}
export function conflict(message: string): never {
  throw new ApiError(409, message);
}
const waits: number[] = [];
export async function lockAcademicWrite(tx: Transaction, shared = false) {
  const start = performance.now();
  if (shared)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(71245024)`;
  else await tx.$executeRaw`SELECT pg_advisory_xact_lock(71245024)`;
  waits.push(Math.round(performance.now() - start));
  if (waits.length > 500) waits.shift();
}
export function lockMetrics() {
  const ordered = [...waits].sort((a, b) => a - b);
  return {
    samples: ordered.length,
    p95Ms: ordered[Math.ceil(ordered.length * 0.95) - 1] ?? 0,
    maxMs: ordered.at(-1) ?? 0,
  };
}
// Only return ranks for rows the caller has already scoped. Shared offerings have one queue.
export async function queuePositions(db: Database, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const rows = await db.$queryRaw<{ id: string; position: number }[]>`
    SELECT e.id, (1+(SELECT count(*) FROM enrollments before_e
      WHERE before_e.offering_id=e.offering_id AND before_e.status='waitlisted'
      AND (before_e.queued_at,before_e.id)<(e.queued_at,e.id)))::int AS position
    FROM enrollments e WHERE e.id=ANY(${ids}::uuid[]) AND e.status='waitlisted'`;
  return new Map(rows.map((r) => [r.id, r.position]));
}
