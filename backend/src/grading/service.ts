import { readFile, writeFile, rename, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { gemini } from "./gemini.ts";
import {
  GradingError,
  keyInput,
  seal,
  unseal,
  type Grader,
} from "./protocol.ts";

export function createService(
  dir: string,
  secret: string,
  generate = gemini,
  now = Date.now,
): Grader {
  const path = join(dir, "gemini.enc");
  let pending = 0;
  let quotaUntil = 0;
  async function read() {
    try {
      return keyInput.parse(
        unseal(secret, "gemini-key-v1", await readFile(path)),
      );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new GradingError("worker");
    }
  }
  return async (job) => {
    if (process.env.GRADING_OFFLINE === "true")
      throw new GradingError("worker");
    if (job.action === "status") return { configured: Boolean(await read()) };
    if (job.action !== "replace" && now() < quotaUntil)
      throw new GradingError("quota");
    if (pending >= 2) throw new GradingError("busy");
    pending++;
    try {
      if (job.action === "replace") {
        const key = keyInput.parse(job.key);
        await generate(key);
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const tmp = join(dir, randomUUID() + ".tmp");
        try {
          await writeFile(tmp, seal(secret, "gemini-key-v1", key), {
            flag: "wx",
            mode: 0o600,
          });
          await rename(tmp, path);
          quotaUntil = 0;
        } finally {
          await rm(tmp, { force: true });
        }
        return { configured: true };
      }
      const current = await read();
      if (!current) throw new GradingError("missing");
      return await generate(current, job.action === "grade" ? job : undefined);
    } catch (error) {
      // A quota response for the shared key must not trigger one request per remaining PDF.
      if (
        job.action !== "replace" &&
        error instanceof GradingError &&
        error.code === "quota"
      )
        quotaUntil = now() + 60_000;
      throw error;
    } finally {
      pending--;
    }
  };
}
