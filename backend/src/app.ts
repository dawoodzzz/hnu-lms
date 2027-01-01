import { trace,operations,health } from "./operations.ts";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { config, production } from "./config.ts";
import type { Database } from "./db.ts";
import { ApiError, errors, notFound } from "./http.ts";
import { authenticate } from "./modules/auth/access.ts";
import { authRoutes } from "./modules/auth/routes.ts";
import { createMailer, type Mailer } from "./modules/auth/mail.ts";
import { administration } from "./modules/admin/routes.ts";
import { academics } from "./modules/academics/routes.ts";
import { serveMaterial } from "./modules/academics/posts.ts";

export function createApp(db: Database, mail: Mailer = createMailer(), draining = () => false) {
  const app = express();
  if (config.TRUSTED_PROXY) app.set("trust proxy", config.TRUSTED_PROXY);
  app.disable("x-powered-by");
  app.disable("etag");
  app.use(trace);
  app.use(helmet({ strictTransportSecurity: production ? undefined : false }));
  app.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const origin = req.get("origin");
    if (origin && origin !== config.WEB_ORIGIN) throw new ApiError(403, "Origin not allowed.");
    if (req.get("sec-fetch-site") === "cross-site" && origin !== config.WEB_ORIGIN)
      throw new ApiError(403, "Cross-site request denied.");
    next();
  });
  // Include CORS headers on validation failures for the allowed React origin.
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  app.use((req, _res, next) => {
    // Reject form posts, including cross-site requests that could use the refresh cookie.
    const xlsx = ["/api/v1/admin/students/import","/api/v1/admin/students/import/preview"].includes(req.path) &&
      req.is("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const material = req.is("multipart/form-data") && (
      (req.method === "POST" && /^\/api\/v1\/teaching\/[^/]+\/items\/[^/]+\/(?:submit|ai\/guides)$/.test(req.path)) ||
      (req.method === "POST" && /^\/api\/v1\/offerings\/[^/]+\/posts$/.test(req.path)) ||
      (req.method === "PATCH" && /^\/api\/v1\/offerings\/[^/]+\/posts\/[^/]+$/.test(req.path))
    );
    if (["POST","PATCH","PUT","DELETE"].includes(req.method) && !xlsx && !material &&
        !req.get("content-type")?.match(/^application\/json(?:\s*;|$)/i)) {
      throw new ApiError(415, "Send application/json.");
    }
    next();
  });
  app.use("/api/v1/admin/academic/imports",express.json({limit:"2mb"}));
  app.use("/api/v1/teaching",express.json({limit:"1mb"}));
  app.use(express.json({ limit: "128kb" }));
  app.get("/internal/health",async(_req,res)=>{res.json(await health(db));});
  app.get("/live", (_req, res) => { res.json({ status: "ok" }); });
  app.get(["/health", "/ready"], async (_req, res) => {
    try {
      if (!draining()) {
        await db.$queryRaw`SELECT 1 FROM auth_sessions LIMIT 1`;
        if (!draining()) return void res.json({ status: "ok", database: "connected" });
      }
    } catch { /* Do not expose connection details. */ }
    res.status(503).json({ status: "unavailable" });
  });
  app.use("/api/v1/auth", authRoutes(db, mail));
  // Native media requests carry the HttpOnly session cookie and support byte ranges.
  app.get("/api/v1/auth/materials/:offeringId/:postId/file", authenticate(db, "media"), serveMaterial(db));
  app.use("/api/v1", authenticate(db));
  app.use("/api/v1/security",operations(db));
  app.use("/api/v1/admin", administration(db));
  app.use("/api/v1", academics(db));
  app.use((_req, _res, next) => next(notFound()));
  app.use(errors);
  return app;
}
