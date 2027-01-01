import { readdir, stat, statfs } from "node:fs/promises";
import { config } from "../../config.ts";
import { type Database, type Transaction } from "../../db.ts";
import { ApiError } from "../../http.ts";
import { discard, privatePath } from "./files.ts";
import { scan } from "../../scanner.ts";

const day = 86400000;
export const retentionDays = 30;
export const cutoff = () => new Date(Date.now() - retentionDays * day);
const checked = new Map<string, number>();
export async function checkExisting(key: string) {
  if (!config.CLAMD_HOST || (checked.get(key) ?? 0) > Date.now()) return;
  await scan(privatePath(key));
  if (checked.size >= 2000) checked.clear();
  checked.set(key, Date.now() + day);
}
export async function usage(db: Transaction, authorId: string) {
  const [current, past, guides] = await Promise.all([
    db.coursePost.aggregate({ where: { authorId }, _sum: { fileSize: true } }),
    db.materialVersion.aggregate({
      where: { post: { authorId }, createdAt: { gte: cutoff() } },
      _sum: { fileSize: true },
    }),
    db.aiGradingGuide.groupBy({
      by: ["fileKey"], where: { authorId, fileKey: { not: null } }, _max: { fileSize: true },
    }),
  ]);
  const archived = past._sum.fileSize ?? 0;
  return {
    used: (current._sum.fileSize ?? 0) + archived + guides.reduce((n, g) => n + (g._max.fileSize ?? 0), 0),
    archived,
    limit: config.STORAGE_MB * 1048576,
    retentionDays,
  };
}
export async function lockStorage(tx: Transaction, authorId: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id=${authorId}::uuid FOR UPDATE`;
}
export async function reserve(tx: Transaction, authorId: string, size: number) {
  const { used, limit } = await usage(tx, authorId);
  if (size + used > limit)
    throw new ApiError(413, "Storage quota exceeded. Earlier attachments count for 30 days.");
}
export async function archive(
  tx: Transaction,
  postId: string,
  revision: number,
  old: {
    fileKey: string | null;
    fileName: string | null;
    fileType: string | null;
    fileSize: number | null;
  },
) {
  const { fileKey, fileName, fileType, fileSize } = old;
  if (fileKey && fileName && fileType && fileSize)
    await tx.materialVersion.create({ data: { postId, revision, fileKey, fileName, fileType, fileSize } });
}
export async function space() {
  const data = await statfs(config.MATERIALS_DIR);
  return { free: data.bavail * data.bsize, total: data.blocks * data.bsize };
}
// Version expiry exceeds the nine-day recovery window. Never unlink a referenced key.
export async function cleanup(db: Database) {
  await db.securityWindow.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await db.user.updateMany({
    where: { mfaUntil: { lt: new Date() } },
    data: { mfaPending: null, mfaUntil: null, mfaChallenge: null },
  });
  await db.materialVersion.deleteMany({ where: { createdAt: { lt: cutoff() } } });
  for (const entry of await readdir(config.MATERIALS_DIR, { withFileTypes: true })) {
    if (entry.isFile() && /^\.incoming-[a-f0-9-]{36}$/.test(entry.name)) {
      const file = await stat(config.MATERIALS_DIR + "/" + entry.name).catch(() => null);
      if (file && file.mtimeMs < Date.now() - 3600000) await discard(entry.name.slice(10), true);
      continue;
    }
    const fileKey = entry.name;
    if (!entry.isFile() || !/^[a-f0-9-]{36}$/.test(fileKey)) continue;
    const info = await stat(privatePath(fileKey)).catch(() => null);
    if (!info || info.mtimeMs > Date.now() - 10 * day) continue;
    const linked = await db.$queryRaw<{ used: boolean }[]>`SELECT EXISTS(
      SELECT 1 FROM course_posts WHERE file_key=${fileKey}
      UNION ALL SELECT 1 FROM material_versions WHERE file_key=${fileKey}
      UNION ALL SELECT 1 FROM submission_revisions WHERE file_key=${fileKey}
      UNION ALL SELECT 1 FROM ai_grading_guides WHERE file_key=${fileKey}
      UNION ALL SELECT 1 FROM assessment_results WHERE file_key=${fileKey}) AS used`;
    if (linked[0]?.used === false) await discard(fileKey);
  }
}
