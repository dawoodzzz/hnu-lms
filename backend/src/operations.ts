import { randomUUID, X509Certificate } from "node:crypto";
import { stat, readFile } from "node:fs/promises";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { config, deployed, production } from "./config.ts";
import { transport } from "./modules/auth/mail.ts";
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
// Only public certificates are mounted in the API. Private keys stay on the web and database servers.
async function certificateExpiry(file: string) {
  try {
    const cert = new X509Certificate(await readFile("/run/secrets/" + file));
    return new Date(cert.validTo);
  } catch {
    return null;
  }
}
async function checkMail() {
  if (!deployed || config.RECOVERY) return null;
  const client = transport();
  try {
    await client.verify();
    return true;
  } catch {
    return false;
  } finally {
    client.close();
  }
}
export async function health(db: Database) {
  const started = performance.now();
  const dbMs = await db.$queryRaw`SELECT 1`
    .then(() => Math.round(performance.now() - started))
    .catch(() => null);
  const [storage, scanner, backup, failed, smtp, webExpiry, dbExpiry] = await Promise.all([
    space().catch(() => null),
    scannerHealth(),
    stat("/status/last-success").catch(() => null),
    stat("/status/failed").catch(() => null),
    checkMail(),
    certificateExpiry("web-crt"),
    certificateExpiry("db-crt"),
  ]);
  const faults = new Set<string>();
  if (dbMs === null || dbMs > 2000) faults.add("database");
  if (scanner === false) faults.add("scanner");
  if (smtp === false) faults.add("mail");
  if (deployed && !config.RECOVERY) {
    for (const [label, expiry] of [["web certificate", webExpiry], ["database certificate", dbExpiry]] as const)
      if (!expiry || expiry.getTime() <= Date.now() + 14 * 86400000) faults.add(label);
  }
  if (deployed && (!storage || storage.free < 1073741824 || storage.free / storage.total < 0.05))
    faults.add("storage");
  if (deployed && (failed || !backup || Date.now() - backup.mtimeMs > 900000)) faults.add("backup");
  for (const [name, at] of failures) if (Date.now() - at < 300000) faults.add(name);
  const environment = config.RECOVERY ? "Recovery" :
    production && process.env.ISOLATED_REHEARSAL === "true" ? "Local rehearsal" :
    production ? "Production" : deployed ? "Staging" : "Development";
  return { dbMs, scanner, backupAt: backup?.mtime ?? null, storage, faults: [...faults],
    deployment: { environment, smtp, webExpiry, dbExpiry, gradingOffline: config.GRADING_OFFLINE,
      version: process.env.RELEASE_ID || "local" } };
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
