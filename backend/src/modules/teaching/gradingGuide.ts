import type { Request, Response } from "express";
import { z } from "zod";
import { audit, type Database, type Transaction } from "../../db.ts";
import { Prisma, type AiGradingGuide } from "../../generated/prisma/client.ts";
import { ApiError, uuid } from "../../http.ts";
import { deployed } from "../../config.ts";
import {
  discard,
  inspectUpload,
  privatePath,
  readUpload,
} from "../academics/files.ts";
import {
  checkExisting,
  lockStorage,
  reserve,
  space,
} from "../academics/storage.ts";
import { type Principal, offeringScope } from "../auth/access.ts";
import { audience, group, mutate, requireRule, taskFor } from "./common.ts";

const points = z.number().positive().max(999999.999).multipleOf(0.001);
const criterion = z.strictObject({
  label: z.string().trim().min(1).max(500),
  points,
});
export const questions = z
  .array(
    z.strictObject({
      label: z.string().trim().min(1).max(500),
      points,
      criteria: z.array(criterion).min(1).max(40),
    }),
  )
  .min(1)
  .max(50);
const input = z.strictObject({
  version: z.number().int().nonnegative(),
  instructions: z.string().trim().max(12000),
  questions,
  confirmed: z.literal(true),
  removeFile: z.boolean().default(false),
});
export type Questions = z.infer<typeof questions>;
export const total = (rows: { points: number }[]) =>
  rows.reduce((s, r) => s.plus(r.points), new Prisma.Decimal(0));

export async function assignment(
  tx: Transaction,
  gid: string,
  taskId: string,
  actor: Principal,
) {
  const a = await taskFor(tx, gid, taskId, actor);
  requireRule(
    a.kind === "ASSIGNMENT" && a.opensAt,
    "AI grading is available for published assignments only.",
  );
  return a;
}
export function latestGuide(
  tx: Transaction,
  assessmentId: string,
  authorId: string,
) {
  return tx.aiGradingGuide.findFirst({
    where: { assessmentId, authorId },
    orderBy: { version: "desc" },
  });
}
export function describeGuide(g: AiGradingGuide) {
  return {
    id: g.id,
    version: g.version,
    createdAt: g.createdAt,
    instructions: g.instructions,
    questions: g.questions,
    maximum: g.maximum.toNumber(),
    fileName: g.fileName,
  };
}
function readForm(req: Request) {
  if (!req.is("multipart/form-data")) return input.parse(req.body);
  const { payload } = z.strictObject({ payload: z.string() }).parse(req.body);
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    throw new ApiError(400, "Invalid grading guide.");
  }
  return input.parse(data);
}

export async function saveGuide(db: Database, req: Request, res: Response) {
  const gid = uuid.parse(req.params.id),
    taskId = uuid.parse(req.params.task),
    actor = req.actor;
  await group(db, actor, gid, true);
  await assignment(db, gid, taskId, actor);
  let keep = false;
  try {
    if (
      req.is("multipart/form-data") &&
      deployed &&
      (await space()).free < 1073741824
    )
      throw new ApiError(503, "Insufficient file storage.");
    await readUpload(req, res, true);
    const data = readForm(req);
    requireRule(
      data.questions.every((q) => total(q.criteria).equals(q.points)),
      "Each question's criteria must add up to its points.",
    );
    const file = req.file ? await inspectUpload(req.file) : null;
    const saved = await mutate(db, actor, gid, async (tx) => {
      const a = await assignment(tx, gid, taskId, actor);
      const old = await latestGuide(tx, taskId, actor.id);
      requireRule(
        (old?.version ?? 0) === data.version,
        "The guide changed. Reload before saving.",
      );
      requireRule(
        total(data.questions).equals(a.maxScore),
        "Question points must add up to the assignment maximum.",
      );
      const ref = file ?? (data.removeFile ? null : old);
      requireRule(
        data.instructions ||
          ref?.fileKey ||
          data.questions.some((q) =>
            q.criteria.some((c) => c.label !== "Overall solution"),
          ),
        "Enter grading instructions, attach a reference PDF or describe the marking criteria.",
      );
      if (file) {
        await lockStorage(tx, actor.id);
        await reserve(tx, actor.id, file.fileSize);
      }
      const guide = await tx.aiGradingGuide.create({
        data: {
          assessmentId: taskId,
          authorId: actor.id,
          version: data.version + 1,
          maximum: a.maxScore,
          questions: data.questions,
          instructions: data.instructions,
          fileName: ref?.fileName ?? null,
          fileKey: ref?.fileKey ?? null,
          fileSize: ref?.fileSize ?? null,
        },
      });
      await audit(tx, actor.id, "save_ai_guide", guide.id, "ai_guide");
      return describeGuide(guide);
    });
    keep = true;
    res.status(201).json({ data: saved });
  } finally {
    if (req.file && !keep) {
      const key = req.file.filename.slice(".incoming-".length);
      await discard(key, true);
      await discard(key);
    }
  }
}

export async function guideFile(db: Database, req: Request, res: Response) {
  const gid = uuid.parse(req.params.id),
    taskId = uuid.parse(req.params.task);
  const guide = await db.aiGradingGuide.findFirstOrThrow({
    where: {
      id: uuid.parse(req.params.guide),
      authorId: req.actor.id,
      assessmentId: taskId,
      assessment: {
        offeringId: gid,
        ...audience(req.actor),
        offering: offeringScope(req.actor),
        kind: "ASSIGNMENT",
        publishedAt: { lte: new Date() },
      },
      fileKey: { not: null },
    },
  });
  await checkExisting(guide.fileKey!);
  res
    .set("Cache-Control", "private, no-store")
    .set("X-Content-Type-Options", "nosniff");
  res.download(privatePath(guide.fileKey!), guide.fileName!, {
    cacheControl: false,
    acceptRanges: false,
  });
}
