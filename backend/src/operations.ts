import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { deployed } from "./config.ts";
import { type Database } from "./db.ts";
import { pagination } from "./http.ts";
import { scannerHealth, failures } from "./scanner.ts";
import { space } from "./modules/academics/storage.ts";
import { allow, facultyScope } from "./modules/auth/access.ts";
import { scope as registrationScope } from "./modules/registration/common.ts";

export const trace: RequestHandler = (req, res, next) => {
  const id = randomUUID();
  const api = req.path.startsWith("/api/");
  const start = performance.now();
  res.set("X-Request-ID", id);
  res.once("close", () => {
    if (deployed && api)
      console.log(
        JSON.stringify({
          id,
          method: req.method,
          status: res.writableFinished ? res.statusCode : 499,
          ms: Math.round(performance.now() - start),
        }),
      );
  });
  next();
};
export async function health(db: Database) {
  const started = performance.now();
  const dbMs = await db.$queryRaw`SELECT 1`
    .then(() => Math.round(performance.now() - started))
    .catch(() => null);
  const [storage, scanner, backup, failed] = await Promise.all([
    space().catch(() => null),
    scannerHealth(),
    stat("/status/last-success").catch(() => null),
    stat("/status/failed").catch(() => null),
  ]);
  const faults = new Set<string>();
  if (dbMs === null || dbMs > 2000) faults.add("database");
  if (scanner === false) faults.add("scanner");
  if (deployed && (!storage || storage.free < 1073741824 || storage.free / storage.total < 0.05))
    faults.add("storage");
  if (deployed && (failed || !backup || Date.now() - backup.mtimeMs > 900000)) faults.add("backup");
  for (const [name, at] of failures) if (Date.now() - at < 300000) faults.add(name);
  return { dbMs, scanner, backupAt: backup?.mtime ?? null, storage, faults: [...faults] };
}
export function operations(db: Database) {
  const router = Router();
  router.use(allow("SUPER_ADMIN", "FACULTY_ADMIN"));
  router.get("/", async (req, res) => {
    const facultyId = facultyScope(req.actor);
    const pending = await db.enrollment.count({
      where: { status: "PENDING_REVIEW", ...registrationScope(req.actor) },
    });
    const service = facultyId ? null : await health(db);
    res.json({ data: { pending, service } });
  });
  router.get("/audit", async (req, res) => {
    const facultyId = facultyScope(req.actor);
    const { action } = z
      .object({
        action: z
          .string()
          .max(60)
          .regex(/^[a-zA-Z0-9_]+$/)
          .optional(),
      })
      .parse(req.query);
    // Restrict the view to local actors. Never expose free-text reasons, old/new values or credentials.
    const where = {
      ...(facultyId
        ? { actor: { OR: [{ facultyId }, { student: { currentProgram: { facultyId } } }] } }
        : {}),
      action: action ? { contains: action } : undefined,
    };
    const page = pagination.parse(req.query);
    const [data, total] = await db.$transaction([
      db.auditEvent.findMany({
        where,
        ...page,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          action: true,
          createdAt: true,
          entityType: true,
          actor: { select: { nameEn: true, role: true } },
        },
      }),
      db.auditEvent.count({ where }),
    ]);
    res.json({ data, total });
  });
  return router;
}
