import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { config, deployed } from "../config.ts";
import { ApiError } from "../http.ts";
import { createService } from "./service.ts";
import {
  failureMessages,
  GradingError,
  reply,
  seal,
  unseal,
  type Grader,
  type Job,
} from "./protocol.ts";

const local = createService(
  resolve("storage/grading"),
  config.MFA_KEY ?? config.AUTH_SECRET,
);
const remote: Grader = async (job) => {
  const secret = (await readFile("/run/secrets/grading", "utf8")).trim();
  const id = randomUUID();
  const pay = seal(
    secret,
    "request-v1",
    JSON.stringify({ id, time: Date.now(), job }),
  );
  const response = await fetch("http://grader:4050/run", {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/octet-stream" },
    body: new Uint8Array(pay),
    signal: AbortSignal.timeout(105000),
  });
  if (!response.ok) throw new GradingError("worker");
  const packet = JSON.parse(
    unseal(secret, "reply-v1", Buffer.from(await response.arrayBuffer())),
  );
  if (packet.id !== id) throw new GradingError("worker");
  return reply.parse(packet.value);
};
export async function requestGrading(req: Request, job: Job) {
  return sendGrading(job, req.app.locals.grading);
}
export function requireGradingOnline() {
  if (config.GRADING_OFFLINE)
    throw new ApiError(
      503,
      "Cloud grading is offline in this environment. Manual marking is available.",
    );
}
export async function sendGrading(job: Job, override?: Grader) {
  requireGradingOnline();
  try {
    const send = override ?? (deployed ? remote : local);
    const result = reply.parse(await send(job));
    if ("error" in result) throw new GradingError(result.error);
    return result;
  } catch (err) {
    const code = err instanceof GradingError ? err.code : "worker";
    throw new ApiError(
      ["blocked", "pdf", "size", "unclear"].includes(code) ? 409 : 503,
      failureMessages[code],
    );
  }
}
