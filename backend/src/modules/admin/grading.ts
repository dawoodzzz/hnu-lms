import type { Router } from "express";
import { z } from "zod";
import { config } from "../../config.ts";
import { audit, type Database } from "../../db.ts";
import { keyInput, model } from "../../grading/protocol.ts";
import { requestGrading } from "../../grading/client.ts";
import { allow } from "../auth/access.ts";
import { sharedLimit } from "../auth/limits.ts";

const settings = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("test") }),
  z.strictObject({ action: z.literal("replace"), key: keyInput }),
]);
export function gradingSettings(r: Router, db: Database) {
  const root = allow("SUPER_ADMIN");
  r.get("/grading", root, async (req, res) => {
    if (config.GRADING_OFFLINE) {
      res.json({ data: { model, configured: false, offline: true } });
      return;
    }
    const status = await requestGrading(req, { action: "status" });
    res.json({
      data: { model, configured: "configured" in status && status.configured },
    });
  });
  r.post(
    "/grading",
    root,
    sharedLimit(db, "grading_admin", 12, "actor"),
    async (req, res) => {
      const job = settings.parse(req.body);
      try {
        await requestGrading(req, job);
      } catch (error) {
        await audit(
          db,
          req.actor.id,
          "grading_" + job.action + "_failed",
          req.actor.id,
          "grading",
        );
        throw error;
      }
      await audit(
        db,
        req.actor.id,
        "grading_" + job.action,
        req.actor.id,
        "grading",
      );
      res.json({ data: { model, configured: true } });
    },
  );
}
