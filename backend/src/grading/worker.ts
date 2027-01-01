import express from "express";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { createService } from "./service.ts";
import {
  gradingRequest,
  GradingError,
  seal,
  unseal,
  type Reply,
} from "./protocol.ts";

const secret = readFileSync("/run/secrets/grading", "utf8").trim();
if (!/^[a-f0-9]{64}$/.test(secret))
  throw Error("Invalid grading configuration.");
const service = createService("/srv/grading", secret);
const app = express();
const packet = z.strictObject({
  id: z.uuid(),
  time: z.number().int(),
  job: gradingRequest,
});
const seen = new Map<string, number>();
app.get("/live", (_req, res) => {
  res.sendStatus(204);
});
app.post(
  "/run",
  express.raw({
    type: "application/octet-stream",
    limit: "18mb",
    inflate: false,
  }),
  async (req, res) => {
    const now = Date.now();
    for (const [id, until] of seen) if (until < now) seen.delete(id);
    let input;
    try {
      input = packet.parse(JSON.parse(unseal(secret, "request-v1", req.body)));
      if (Math.abs(now - input.time) > 30000 || seen.has(input.id))
        throw Error();
      seen.set(input.id, input.time + 30000);
    } catch {
      res.sendStatus(403);
      return;
    }
    let value: Reply;
    try {
      value = await service(input.job);
    } catch (error) {
      value = { error: error instanceof GradingError ? error.code : "worker" };
      console.warn(
        JSON.stringify({
          event: "grading_failed",
          reason: value.error,
          ms: Date.now() - now,
        }),
      );
    }
    res
      .type("application/octet-stream")
      .send(seal(secret, "reply-v1", JSON.stringify({ id: input.id, value })));
  },
);
app.use(((_err, _req, res, _next) => {
  res.sendStatus(400);
}) as express.ErrorRequestHandler);
app.listen(4050, "0.0.0.0");
