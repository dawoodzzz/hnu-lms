import type { RequestHandler } from "express";
import { createHmac } from "node:crypto";
import { config } from "../../config.ts";
import type { Database } from "../../db.ts";
import { ApiError, email } from "../../http.ts";

export function sharedLimit(
  db: Database,
  group: string,
  limit: number,
  kind: "actor" | "network" | "email" | "challenge",
): RequestHandler {
  return async (req, res, next) => {
    const identifier =
      kind === "actor"
        ? req.actor.id
        : kind === "email"
          ? email.parse(req.body?.email)
          : kind === "challenge"
            ? String(req.body?.challenge)
            : req.ip;
    const bucket = createHmac("sha256", config.AUTH_SECRET)
      .update(group + ":" + identifier)
      .digest("hex");
    const [row] = await db.$queryRaw<{ hits: number; expires_at: Date }[]>`
      INSERT INTO security_windows (bucket,expires_at) VALUES (${bucket},now()+interval '10 minutes')
      ON CONFLICT(bucket) DO UPDATE SET
        hits=CASE WHEN security_windows.expires_at<=now() THEN 1 ELSE security_windows.hits+1 END,
        expires_at=CASE WHEN security_windows.expires_at<=now() THEN excluded.expires_at ELSE security_windows.expires_at END
      RETURNING hits,expires_at`;
    if (!row || row.hits > limit) {
      res.set(
        "Retry-After",
        String(Math.max(1, Math.ceil(((row?.expires_at.getTime() ?? Date.now()) - Date.now()) / 1000))),
      );
      throw new ApiError(429, "Too many requests. Try again later.");
    }
    next();
  };
}
