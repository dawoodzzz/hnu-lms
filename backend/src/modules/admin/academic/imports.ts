import { Router } from "express";
import { z } from "zod";
import type { Database, Transaction } from "../../../db.ts";
import type { Principal } from "../../auth/access.ts";
import { facultyScope } from "../../auth/access.ts";
import { ApiError, uuid } from "../../../http.ts";
import { production } from "../../../config.ts";
import { scan } from "../../../scanner.ts";
import { lockAcademicWrite } from "../../registration/requests.ts";
import { inspectPlan } from "./curriculum.ts";
import { inspectHistory } from "./history.ts";
import { format, hash, Report } from "./packageFormat.ts";

function invalid(raw: unknown, error: z.ZodError) {
  const r = new Report();
  const input = raw as {
    status?: string;
    productionReady?: boolean;
    reviewNotes?: unknown[];
    courses?: { code?: string; sourcePage?: number }[];
  } | null;
  if (input?.status === "DRAFT_FOR_REVIEW" || input?.productionReady === false) {
    r.reject(
      "Draft",
      "Review only. Supply a separate, approved package containing verified course codes, prerequisites and levels.",
    );
    if (Array.isArray(input.reviewNotes))
      for (const note of input.reviewNotes.slice(0, 100)) {
        const n = z
          .object({
            id: z.string().max(80),
            noteAr: z.string().max(500),
            pages: z.array(z.number()).optional(),
          })
          .safeParse(note);
        if (n.success) r.reject(n.data.id, n.data.noteAr, n.data.pages?.[0] ?? null);
      }
    if (Array.isArray(input.courses))
      for (const [i, rawCourse] of input.courses.slice(0, 500).entries()) {
        const result = z
          .object({
            code: z.string().max(30).nullish(),
            ref: z.string().max(30).optional(),
            titleAr: z.string().max(180).nullish(),
            titleEn: z.string().max(180).nullish(),
            sourcePage: z.number().optional(),
            credits: z.number().optional(),
            review: z.array(z.string().max(80)).max(15).optional(),
          })
          .safeParse(rawCourse);
        if (!result.success) continue;
        const c = result.data;
        r.add(
          "Draft course",
          c.code || c.ref || String(i + 1),
          c.sourcePage ?? null,
          "REJECTED",
          [c.titleEn, c.titleAr, c.credits !== undefined ? c.credits + " credits" : "", ...(c.review ?? [])]
            .filter(Boolean)
            .join(" · "),
        );
      }
  } else
    for (const issue of error.issues.slice(0, 200)) {
      const [list, index] = issue.path;
      const c =
        list === "courses" && typeof index === "number" && Array.isArray(input?.courses)
          ? input.courses[index]
          : null;
      const path = issue.path.map((v) => (typeof v === "number" ? v + 1 : v)).join(" · ");
      r.reject(path || "Package", issue.message, typeof c?.sourcePage === "number" ? c.sourcePage : null);
    }
  return {
    valid: false,
    rows: r.rows,
    totals: null,
    digest: null,
    preview: null,
    applied: false,
    existing: false,
    created: 0,
  };
}
async function run(
  tx: Transaction,
  actor: Principal | null,
  p: z.infer<typeof format>,
  commit: boolean,
  preview?: string,
) {
  if (commit) await lockAcademicWrite(tx);
  const scope = actor ? facultyScope(actor) : undefined;
  const r = new Report();
  const plan =
    p.kind === "CURRICULUM"
      ? await inspectPlan(tx, p, actor?.role === "SUPER_ADMIN" || !actor, scope, r)
      : await inspectHistory(tx, p, scope, r);
  const digest = hash(p);
  const key = { cohort: p.cohort, kind: p.kind, version: p.version };
  const old = plan.programId
    ? await tx.academicImport.findUnique({
        where: { programId_cohort_kind_version: { programId: plan.programId, ...key } },
      })
    : null;
  if (old && old.digest !== digest)
    r.add(
      "Version",
      p.version,
      null,
      "CONFLICT",
      "This version already has a different fingerprint. Issue a new version.",
    );
  const delta = r.rows.filter((row) => row.state === "NEW").length;
  if (old && old.digest === digest && delta)
    r.reject(
      p.version,
      "Some previously imported records are missing. Review the database before continuing.",
    );
  if (!actor && (p.kind !== "CURRICULUM" || p.status !== "PILOT" || production || delta))
    throw new ApiError(409, "The demonstration no longer matches the starter plan.");
  const proof = hash({ digest, program: plan.programId, rows: r.rows, existing: old?.id, actor: actor?.id });
  let id = old?.id;
  if (commit) {
    if (!r.valid) throw new ApiError(409, "Resolve all rejected or conflicting records before importing.");
    if (!old) {
      if (actor && preview !== proof)
        throw new ApiError(409, "The file or the catalog has changed. Preview it again.");
      const programId = await plan.apply();
      const snapshot = JSON.parse(
        JSON.stringify({
          totals: plan.totals,
          status: p.status,
          ...(p.kind === "CURRICULUM" ? { package: p } : { target: p.target, sourceSha256: p.sourceSha256 }),
        }),
      );
      const row = await tx.academicImport.create({
        data: { ...key, programId, actorId: actor?.id ?? null, source: p.source, digest, snapshot },
      });
      id = row.id;
      if ("save" in plan) await plan.save(id);
      await tx.auditEvent.create({
        data: {
          actorId: actor?.id ?? null,
          action: p.kind === "CURRICULUM" ? "import_curriculum" : "import_history",
          entityType: "academic_import",
          entityId: id,
          newValue: JSON.stringify({
            ...key,
            digest,
            programId,
            newRecords: delta,
            matching: r.rows.length - delta,
            ...(p.kind === "CURRICULUM"
              ? { added: r.rows.filter((v) => v.state === "NEW").map((v) => [v.type, v.key]) }
              : {}),
          }),
        },
      });
    }
  }
  return {
    valid: r.valid,
    rows: r.rows,
    digest,
    preview: proof,
    totals: plan.totals,
    existing: !!old,
    applied: commit,
    created: commit && !old ? delta : 0,
    id,
  };
}
export async function bootstrapPilot(db: Database, raw: unknown) {
  const p = format.parse(raw);
  if (p.kind !== "CURRICULUM" || p.status !== "PILOT" || production)
    throw new Error("Staging catalog required");
  if (await db.academicImport.findFirst({ where: { kind: p.kind, digest: hash(p) } })) return;
  await db.$transaction((tx) => run(tx, null, p, true), { timeout: 30000 });
}
const envelope = z.strictObject({
  package: z.unknown(),
  preview: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  confirmed: z.boolean().optional(),
});
export function imports(db: Database) {
  const router = Router();
  router.get("/", async (req, res) => {
    const facultyId = facultyScope(req.actor, uuid.parse(req.query.facultyId));
    const data = await db.academicImport.findMany({
      where: { program: { facultyId } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        createdAt: true,
        version: true,
        source: true,
        kind: true,
        cohort: true,
        digest: true,
        snapshot: true,
        program: { select: { code: true, name: true } },
        actor: { select: { nameEn: true } },
      },
      take: 100,
    });
    res.json({
      data: data.map(({ snapshot, ...v }) => {
        const { totals, status } = snapshot as { totals: unknown; status: string };
        return { ...v, totals, status };
      }),
    });
  });
  router.get("/:id", async (req, res) => {
    const row = await db.academicImport.findFirstOrThrow({
      where: { id: uuid.parse(req.params.id), program: { facultyId: facultyScope(req.actor) } },
      select: {
        snapshot: true,
        attempts: {
          orderBy: [{ sourcePage: "asc" }, { id: "asc" }],
          select: {
            sourceCode: true,
            sourcePage: true,
            startYear: true,
            season: true,
            credits: true,
            percentage: true,
            publishedAt: true,
            student: { select: { studentNo: true } },
            band: { select: { code: true, version: true } },
            course: { select: { code: true } },
          },
        },
      },
    });
    res.json({ data: row });
  });
  for (const op of ["preview", "apply"]) {
    router.post("/" + op, async (req, res) => {
      const body = envelope.parse(req.body);
      const commit = op === "apply";
      if (commit && (!body.confirmed || !body.preview))
        throw new ApiError(400, "Preview and confirm the package first.");
      const parsed = format.safeParse(body.package);
      if (!parsed.success) {
        if (commit) throw new ApiError(400, "Invalid import package.");
        return void res.json({ data: invalid(body.package, parsed.error) });
      }
      await scan(Buffer.from(JSON.stringify(parsed.data)));
      const data = await db.$transaction((tx) => run(tx, req.actor, parsed.data, commit, body.preview), {
        timeout: 45000,
        isolationLevel: commit ? "ReadCommitted" : "RepeatableRead",
      });
      res.json({ data });
    });
  }
  return router;
}
