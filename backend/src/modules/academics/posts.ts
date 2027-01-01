import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { audit, type Database } from "../../db.ts";
import { ApiError, notFound, pagination, uuid } from "../../http.ts";
import type { CoursePost, CreatePostResponse, PostsResponse } from "../../contracts/api.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { targetSection, audience } from "../teaching/common.ts";
import { allow, offeringScope } from "../auth/access.ts";
import { discard, inspectUpload, privatePath, readUpload } from "./files.ts";
import { archive, checkExisting, cutoff, lockStorage, reserve, space, usage } from "./storage.ts";
import { config, deployed } from "../../config.ts";

export function teachingWeeks(startsOn: Date, endsOn: Date) {
  return Math.floor((endsOn.getTime() - startsOn.getTime()) / (7 * 86400000)) + 1;
}

const title = z.string().trim().min(1).max(200);
const link = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Enter an HTTP or HTTPS address.");
const positive = z
  .union([z.number(), z.string().regex(/^\d+$/)])
  .transform(Number)
  .pipe(z.number().int().positive().max(2147483647));
const fields = {
  sectionId:uuid.nullish(), kind: z.literal("MATERIAL"),
  title,
  weekNumber: positive,
  body: z.string().trim().max(10000).optional(),
  url: link.optional(),
};
const material = z.strictObject(fields);
const edit = z.strictObject({
  ...fields,
  revision: positive,
  removeFile: z.union([z.boolean(), z.enum(["true", "false"])]).optional(),
});
const announcement = z.strictObject({
  sectionId:uuid.nullish(), kind: z.literal("ANNOUNCEMENT"),
  title,
  body: z.string().trim().min(1).max(10000),
});

const selection = {
  id: true,
  sectionId:true, parentId: true,
  authorId: true,
  author:{select:{nameEn:true}}, locked:true,
  kind: true,
  title: true,
  body: true,
  url: true,
  publishedAt: true,
  editedAt: true,
  weekNumber: true,
  revision: true,
  fileName: true,
  fileType: true,
  fileSize: true,
} satisfies Prisma.CoursePostSelect;
type Post = Prisma.CoursePostGetPayload<{ select: typeof selection }>;
function view({ authorId, author, ...row }: Post, editor?: string): CoursePost {
  return {
    ...row,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    editedAt: row.editedAt?.toISOString() ?? null,
    authorName:author.nameEn,
    canEdit: row.kind === "MATERIAL" && authorId === editor,
  };
}

let receiving = 0;
export function coursePosts(db: Database) {
  const router = Router();
  router.get("/offerings/feed/posts",async(req,res)=>{
    const {termId}=z.object({termId:uuid.optional()}).parse(req.query);
    const rows=await db.coursePost.findMany({
      where:{...audience(req.actor),hidden:false,publishedAt:{lte:new Date()},offering:{AND:[offeringScope(req.actor),{facultyTerm:{termId}}]}},
      select:{...selection,offeringId:true,offering:{select:{state:true}}},
      orderBy:[{publishedAt:"desc"},{id:"asc"}],...pagination.parse(req.query)
    });
    res.json({data:rows.map(({offeringId,offering,...row})=>({
      offeringId,...view(row,["DOCTOR","TA"].includes(req.actor.role)&&offering.state==="OPEN"?req.actor.id:undefined)
    }))});
  });
  router.get("/offerings/:id/posts", async (req, res) => {
    const data = await db.offering.findFirstOrThrow({
      where: { id: uuid.parse(req.params.id), ...offeringScope(req.actor) },
      select: {
        id: true,
        state: true,
        posts: {
          where: { ...audience(req.actor),hidden:false, publishedAt: { lte: new Date() } },
          ...pagination.parse(req.query),
          select: selection,
          orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
        },
      },
    });
    const editor = ["DOCTOR","TA"].includes(req.actor.role) && data.state === "OPEN" ? req.actor.id : undefined;
    res.json({
      data: { id: data.id, posts: data.posts.map((p) => view(p, editor)) },
    } satisfies PostsResponse);
  });

  const historyEnabled = deployed || !!config.CLAMD_HOST;
  router.get("/materials/storage", allow("DOCTOR","TA"), async (req, res) => {
    res.json({
      data: { ...(await usage(db, req.actor.id)), historyEnabled, screening: !!config.CLAMD_HOST },
    });
  });
  const versions = "/offerings/:id/posts/:postId/versions";
  router.get(versions, allow("DOCTOR","TA"), async (req, res) => {
    const authorId = req.actor.id;
    const post = await db.coursePost.findFirstOrThrow({
      where: {
        id: uuid.parse(req.params.postId),
        authorId, ...audience(req.actor),
        kind: "MATERIAL",
        offering: { id: uuid.parse(req.params.id), ...offeringScope(req.actor), state: "OPEN" },
      },
      select: {
        versions: {
          where: { createdAt: { gte: cutoff() } },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            createdAt: true,
            revision: true,
            fileName: true,
            fileType: true,
            fileSize: true,
          },
        },
      },
    });
    res.json({ data: post.versions });
  });
  router.post(versions + "/:versionId/restore", allow("DOCTOR","TA"), async (req, res) => {
    const authorId = req.actor.id;
    const postId = uuid.parse(req.params.postId);
    const offeringId = uuid.parse(req.params.id);
    const { revision } = z.strictObject({ revision: positive }).parse(req.body);
    const where = {
      id: uuid.parse(req.params.versionId),
      postId,
      createdAt: { gte: cutoff() },
      post: {
        authorId, ...audience(req.actor),
        kind: "MATERIAL" as const,
        offering: { id: offeringId, ...offeringScope(req.actor), state: "OPEN" as const },
      },
    };
    const past = await db.materialVersion.findFirstOrThrow({ where });
    await checkExisting(past.fileKey);
    await db.$transaction(async (tx) => {
      await lockStorage(tx, authorId);
      const old = await tx.coursePost.findFirstOrThrow({ where: { ...audience(req.actor), id: postId, authorId, offeringId } });
      if (old.revision !== revision) throw new ApiError(409, "Refresh before restoring this attachment.");
      const { fileKey, fileName, fileType, fileSize } = await tx.materialVersion.findFirstOrThrow({
        where: { ...where, createdAt: { gte: cutoff() } },
      });
      await tx.materialVersion.delete({ where: { id: past.id } });
      await archive(tx, postId, revision, old);
      await tx.coursePost.update({
        where: { id: postId, revision },
        data: { fileKey, fileName, fileType, fileSize, revision: { increment: 1 }, editedAt: new Date() },
      });
      await audit(tx, authorId, "restore_attachment", postId, "course_post");
    });
    res.sendStatus(204);
  });
  const save: RequestHandler = async (req, res) => {
    const offeringId = uuid.parse(req.params.id);
    const postId = req.method === "PATCH" ? uuid.parse(req.params.postId) : undefined;
    const authorId = req.actor.id;
    const owner = { id: offeringId, ...offeringScope(req.actor), state: "OPEN" as const };
    // Check group ownership before accepting bytes and again when committing the write.
    await db.offering.findFirstOrThrow({ where: owner, select: { id: true } });
    let committed = false;
    const receivingFile = Boolean(req.is("multipart/form-data"));
    if (receivingFile && receiving >= 3) throw new ApiError(503, "Upload slots are busy. Try again shortly.");
    if (receivingFile) receiving++;
    try {
      if (receivingFile && historyEnabled && (await space()).free < 1073741824 + receiving * 536870912)
        throw new ApiError(503, "Upload storage is low. Try again later.");
      await readUpload(req, res);
      const update = postId ? edit.parse(req.body) : null;
      const input =
        update ?? (req.body?.kind === "MATERIAL" ? material.parse(req.body) : announcement.parse(req.body));
      if (input.kind !== "MATERIAL" && req.file)
        throw new ApiError(400, "Only materials accept attachments.");
      const remove = update?.removeFile === "true" || update?.removeFile === true;
      if (remove && req.file) throw new ApiError(400, "Choose either replace or remove.");
      const file = req.file ? await inspectUpload(req.file) : undefined;
      const result = await db.$transaction(async (tx) => {
        await lockStorage(tx, authorId);
        if (file) await reserve(tx, authorId, file.fileSize);
        const group = await tx.offering.findFirstOrThrow({
          where: owner,
          select: { facultyTerm: { select: { term: { select: { startsOn: true, endsOn: true } } } } },
        });
        const term = group.facultyTerm.term;
        if (input.kind === "MATERIAL" && input.weekNumber > teachingWeeks(term.startsOn, term.endsOn)) {
          throw new ApiError(400, "Choose a week within the teaching term.");
        }
        const old = postId
          ? await tx.coursePost.findFirstOrThrow({
              where: { ...audience(req.actor), id: postId, authorId, offeringId, kind: "MATERIAL", publishedAt: { lte: new Date() } },
              select: {
                fileKey: true,
                fileName: true,
                fileType: true,
                fileSize: true,
                body: true,
                url: true,
              },
            })
          : null;
        const resource =
          file ??
          (!remove && old
            ? {
                fileKey: old.fileKey,
                fileName: old.fileName,
                fileSize: old.fileSize,
                fileType: old.fileType,
              }
            : { fileKey: null, fileName: null, fileSize: null, fileType: null });
        const body = (input.body ?? old?.body) || null;
        const url = input.kind === "MATERIAL" ? (input.url ?? old?.url) || null : null;
        if (!resource.fileKey && !body && !url) throw new ApiError(400, "Add a file, a link or notes.");
        const values = {
          title: input.title,
          body,
          url,
          ...resource,
          weekNumber: input.kind === "MATERIAL" ? input.weekNumber : null,
        };
        const select = { ...selection, offeringId: true, createdAt: true } as const;
        let saved;
        if (postId && update) {
          const changed = await tx.coursePost.updateMany({
            where: { id: postId, offeringId, authorId, kind: "MATERIAL", revision: update.revision },
            data: { ...values, revision: { increment: 1 }, editedAt: new Date() },
          });
          if (!changed.count) throw new ApiError(409, "This material changed. Refresh before editing again.");
          if (old && historyEnabled && (remove || file)) await archive(tx, postId, update.revision, old);
          saved = await tx.coursePost.findUniqueOrThrow({ where: { id: postId }, select });
        } else {
          saved = await tx.coursePost.create({
            data: { ...values, sectionId:await targetSection(tx,req.actor,offeringId,input.sectionId), kind: input.kind, authorId, offeringId, publishedAt: new Date() },
            select,
          });
        }
        await audit(tx, authorId, postId ? "edit_material" : "publish_post", saved.id, "course_post");
        return { saved, replaced: remove || file ? old?.fileKey : null };
      });
      committed = true;
      // Immutable UUID keys allow an older database recovery point to find its file.
      if (!historyEnabled) await discard(result.replaced);
      const { createdAt, offeringId: groupId, ...post } = result.saved;
      res.status(postId ? 200 : 201).json({
        data: {
          ...view(post, authorId),
          offeringId: groupId,
          authorId,
          createdAt: createdAt.toISOString(),
        },
      } satisfies CreatePostResponse);
    } finally {
      if (receivingFile) receiving--;
      if (!committed && req.file) {
        const key = req.file.filename.slice(".incoming-".length);
        await discard(key, true);
        await discard(key);
      }
    }
  };
  router.post("/offerings/:id/posts", allow("DOCTOR","TA"), save);
  router.patch("/offerings/:id/posts/:postId", allow("DOCTOR","TA"), save);
  return router;
}

export function serveMaterial(db: Database): RequestHandler {
  return async (req, res, next) => {
    const row = await db.coursePost.findFirstOrThrow({
      where: {
        id: uuid.parse(req.params.postId),
        offeringId: uuid.parse(req.params.offeringId),
        kind: "MATERIAL",
        publishedAt: { lte: new Date() },
        ...audience(req.actor), hidden:false, offering: { is: offeringScope(req.actor) },
      },
      select: { fileKey: true, fileName: true, fileType: true },
    });
    if (!row.fileKey || !row.fileType || !row.fileName) throw notFound();
    await checkExisting(row.fileKey);
    res.attachment(row.fileName);
    if (
      req.query.download !== "1" &&
      (row.fileType.startsWith("video/") || row.fileType === "application/pdf")
    ) {
      res.set("Content-Disposition", String(res.get("Content-Disposition")).replace(/^attachment/, "inline"));
    }
    res.set("Content-Type", row.fileType);
    res.sendFile(privatePath(row.fileKey), { acceptRanges: true, cacheControl: false }, (err) => {
      if (!err || res.headersSent || res.destroyed) return;
      const status = "status" in err ? err.status : null;
      if (status === 416) {
        res.sendStatus(416);
        return;
      }
      next(status === 404 ? notFound() : err);
    });
  };
}
