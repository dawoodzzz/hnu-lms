import type { Request, Response } from "express";
import { z } from "zod";
import { audit, type Database } from "../../db.ts";
import { ApiError, uuid, notFound } from "../../http.ts";
import { config, deployed } from "../../config.ts";
import {
  discard,
  inspectUpload,
  privatePath,
  readUpload,
} from "../academics/files.ts";
import { checkExisting, lockStorage, space } from "../academics/storage.ts";
import {
  student,
  audience,
  memberScope,
  group,
  mutate,
  taskFor,
  isWork,
  requireRule,
  checkOpen,
} from "./common.ts";

const form = z.strictObject({
  requestKey: uuid,
  response: z.string().trim().max(12000).optional(),
  version: z.coerce.number().int().nonnegative(),
});
let uploading = 0;
export async function submitWork(db: Database, req: Request, res: Response) {
  const gid = uuid.parse(req.params.id),
    id = uuid.parse(req.params.task);
  await student(db, req.actor, gid);
  const uploadingFile = !!req.is("multipart/form-data");
  if (uploadingFile && uploading >= 5)
    throw new ApiError(429, "Please try uploading again in a moment.");
  if (uploadingFile) uploading++;
  let keep = false;
  try {
    if (
      uploadingFile &&
      deployed &&
      (await space()).free < 1073741824 + uploading * 536870912
    )
      throw new ApiError(503, "Insufficient file storage.");
    await readUpload(req, res);
    const input = form.parse(req.body);
    const file = req.file ? await inspectUpload(req.file) : null;
    if (!input.response && !file)
      throw new ApiError(400, "Write a response or attach a file.");
    const saved = await mutate(db, req.actor, gid, async (tx, g) => {
      const enrollment = await student(tx, req.actor, gid);
      const key = { enrollmentId: enrollment.id, assessmentId: id };
      const existing = await tx.submissionRevision.findFirst({
        where: { requestKey: input.requestKey, result: key },
      });
      if (existing) return { receipt: existing, created: false };
      requireRule(
        !(await tx.resultRevision.count({
          where: {
            enrollmentId: enrollment.id,
            state: { in: ["SUBMITTED", "APPROVED"] },
          },
        })),
        "The course result is under review.",
      );
      const task = await taskFor(tx, gid, id, req.actor);
      requireRule(isWork(task), "This item does not accept files or text.");
      if (file) {
        await lockStorage(tx, req.actor.id);
        const used = await tx.submissionRevision.aggregate({
          where: {
            result: {
              enrollment: {
                studentTerm: { student: { userId: req.actor.id } },
              },
            },
          },
          _sum: { fileSize: true },
        });
        if (
          (used._sum.fileSize ?? 0) + file.fileSize >
          config.STORAGE_MB * 1048576
        )
          throw new ApiError(413, "Submission storage quota exceeded.");
      }
      const now = new Date();
      checkOpen(task, now);
      const where = { enrollmentId_assessmentId: key };
      const old = await tx.assessmentResult.findUnique({
        where,
        include: { _count: { select: { submissions: true } } },
      });
      requireRule(
        !old ||
          (!old.releasedAt && old.score === null && old._count.submissions > 0),
        "Grading has started. Submissions are locked.",
      );
      requireRule(
        (old?._count.submissions ?? 0) === input.version,
        "A newer submission exists. Refresh your receipt.",
      );
      const values = {
        submittedAt: now,
        response: input.response || null,
        fileKey: file?.fileKey ?? null,
      };
      const row = await tx.assessmentResult.upsert({
        where,
        create: { ...key, ...values, revision: 1 },
        update: { ...values, revision: { increment: 1 } },
      });
      const receipt = await tx.submissionRevision.create({
        data: {
          resultId: row.id,
          createdAt: now,
          requestKey: input.requestKey,
          version: input.version + 1,
          response: input.response || null,
          ...file,
        },
      });
      await audit(
        tx,
        req.actor.id,
        "submit_work",
        receipt.id,
        "submission_revision",
      );
      return { receipt, created: true };
    });
    keep = saved.created;
    const { id: receiptId, createdAt, version } = saved.receipt;
    res
      .status(saved.created ? 201 : 200)
      .json({ data: { id: receiptId, createdAt, version } });
  } finally {
    if (uploadingFile) uploading--;
    if (req.file && !keep) {
      const key = req.file.filename.slice(".incoming-".length);
      await discard(key, true);
      await discard(key);
    }
  }
}
export async function download(db: Database, req: Request, res: Response) {
  const gid = uuid.parse(req.params.id);
  await group(db, req.actor, gid);
  const row = await db.submissionRevision.findFirstOrThrow({
    where: {
      id: uuid.parse(req.params.receipt),
      result: {
        enrollment: { ...memberScope(req.actor), offeringId: gid },
        assessment: { offeringId: gid, ...audience(req.actor) },
      },
    },
  });
  if (!row.fileKey || !row.fileName) throw notFound();
  await checkExisting(row.fileKey);
  res.set("Cache-Control", "private, no-store");
  res.set("X-Content-Type-Options", "nosniff");
  // Storage keys have no extension. The authenticated viewer needs the inspected MIME type.
  if (row.fileType === "application/pdf") res.type("application/pdf");
  res.download(privatePath(row.fileKey), row.fileName, {
    cacheControl: false,
    acceptRanges: false,
  });
}
