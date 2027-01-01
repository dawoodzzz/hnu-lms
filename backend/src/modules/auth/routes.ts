import { verifyFactor } from "./secondFactor.ts";
import { sharedLimit } from "./limits.ts";
import { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config, deployed } from "../../config.ts";
import type { Database } from "../../db.ts";
import { email, failure, universityEmail } from "../../http.ts";
import type {
  AcceptedResponse,
  LoginResponse,
  MeResponse,
  RefreshResponse,
} from "../../contracts/api.ts";
import { authenticate } from "./access.ts";
import type { Mailer } from "./mail.ts";
import { authService } from "./service.ts";

const password = z.string().min(12).max(128);
const codeBody = z.strictObject({
  email: universityEmail,
  password,
  code: z.string().regex(/^\d{8}$/),
});
const activation = z.strictObject({
  email: universityEmail,
  universityId: z.string().trim().min(1).max(64),
});
const cookie = "hnu_refresh";
const cookieOptions = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: deployed,
  path: "/api/v1/auth",
};
const accepted: AcceptedResponse = {
  message: "If your details match an eligible account, a code will be sent.",
};

function issue(
  res: Response,
  pair: {
    accessToken: string;
    accessExpiresAt: Date;
    refreshToken: string;
    expiresAt: Date;
  },
): RefreshResponse {
  res.cookie(cookie, pair.refreshToken, {
    ...cookieOptions,
    expires: pair.expiresAt,
  });
  return {
    accessToken: pair.accessToken,
    accessExpiresAt: pair.accessExpiresAt.toISOString(),
  };
}

function limit(max: number, perEmail = false) {
  return rateLimit({
    windowMs: 10 * 60_000,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: failure(429, "Too many requests. Try again later."),
    ...(perEmail
      ? { keyGenerator: (req) => email.parse(req.body?.email) }
      : {}),
  });
}

export function authRoutes(db: Database, mail: Mailer) {
  const router = Router();
  const service = authService(db, mail);
  const protect = authenticate(db);
  const guarded = !!config.MFA_KEY;
  const byEmail = (group: string, n: number) =>
    guarded ? sharedLimit(db, group, n, "email") : limit(n, true);
  const issueLimit = byEmail("issue", 3);
  const verifyLimit = byEmail("verify", 6);
  const ipLimit = guarded
    ? sharedLimit(db, "auth", 1200, "network")
    : limit(40);
  router.post("/login", ipLimit, byEmail("login", 10), async (req, res) => {
    const input = z
      .strictObject({
        email: universityEmail,
        password: z.string().min(1).max(256),
      })
      .parse(req.body);
    const result = await service.login(input.email, input.password);
    if ("challenge" in result) return void res.status(202).json(result);
    const { pair, user } = result;
    res.json({ ...issue(res, pair), user } satisfies LoginResponse);
  });
  router.post(
    "/mfa/verify",
    ipLimit,
    sharedLimit(db, "factor", 6, "challenge"),
    async (req, res) => {
      const { challenge, code, reset } = z
        .strictObject({
          challenge: z.string().regex(/^[a-f0-9]{64}$/),
          code: z.string().trim().min(6).max(24),
          reset: z.boolean().default(false),
        })
        .parse(req.body);
      const login = await verifyFactor(db, challenge, code, reset);
      if (!login)
        return void res.clearCookie(cookie, cookieOptions).sendStatus(204);
      res.json({
        ...issue(res, login.pair),
        user: login.user,
        recoveryCodes: login.recoveryCodes,
      });
    },
  );
  router.get("/sessions", protect, async (req, res) => {
    const rows = await db.authSession.findMany({
      where: {
        userId: req.actor.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true, createdAt: true, expiresAt: true, mfaVerified: true },
      orderBy: { createdAt: "desc" },
    });
    res.json({
      data: rows.map((row) => ({ ...row, current: row.id === req.sessionId })),
    });
  });
  router.delete("/sessions/:id", protect, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    if (id === req.sessionId)
      return void res
        .status(400)
        .json(failure(400, "Use sign out for this session."));
    await db.$transaction(async (tx) => {
      const changed = await tx.authSession.updateMany({
        where: { id, userId: req.actor.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (changed.count)
        await tx.auditEvent.create({
          data: {
            actorId: req.actor.id,
            entityId: id,
            entityType: "auth_session",
            action: "session_revoked",
          },
        });
    });
    res.sendStatus(204);
  });
  router.delete("/sessions", protect, async (req, res) => {
    await db.$transaction(async (tx) => {
      const changed = await tx.authSession.updateMany({
        where: {
          userId: req.actor.id,
          id: { not: req.sessionId },
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date() },
      });
      if (changed.count)
        await tx.auditEvent.create({
          data: {
            actorId: req.actor.id,
            entityId: req.actor.id,
            action: "logout_others",
            entityType: "user",
          },
        });
    });
    res.sendStatus(204);
  });
  router.post(
    "/refresh",
    guarded ? sharedLimit(db, "refresh", 6000, "network") : limit(60),
    async (req, res) => {
      const value = req
        .get("cookie")
        ?.split(/;\s*/)
        .find((v) => v.startsWith(cookie + "="))
        ?.slice(cookie.length + 1);
      const { expectedUserId } = z
        .strictObject({ expectedUserId: z.uuid().optional() })
        .parse(req.body ?? {});
      res.json(issue(res, await service.rotate(value, expectedUserId)));
    },
  );
  router.post("/activation/request", ipLimit, issueLimit, async (req, res) => {
    const input = activation.parse(req.body);
    await service.requestCode(input.email, "ACTIVATION", input.universityId);
    res.status(202).json(accepted);
  });
  router.post("/password/forgot", ipLimit, issueLimit, async (req, res) => {
    const input = z.strictObject({ email: universityEmail }).parse(req.body);
    await service.requestCode(input.email, "PASSWORD_RESET");
    res.status(202).json(accepted);
  });
  for (const [path, purpose] of [
    ["/activation/confirm", "ACTIVATION"],
    ["/password/reset", "PASSWORD_RESET"],
  ] as const) {
    router.post(path, ipLimit, verifyLimit, async (req, res) => {
      const input = codeBody.parse(req.body);
      await service.confirm(input.email, purpose, input.code, input.password);
      res.clearCookie(cookie, cookieOptions).sendStatus(204);
    });
  }
  router.get("/me", protect, (req, res) => {
    res.json({ user: req.actor } satisfies MeResponse);
  });
  router.post(
    "/password/change",
    protect,
    guarded ? sharedLimit(db, "change", 10, "actor") : limit(10),
    async (req, res) => {
      const input = z
        .strictObject({ currentPassword: z.string().min(1).max(256), password })
        .refine((v) => v.password !== v.currentPassword)
        .parse(req.body);
      await service.changePassword(
        req.actor.id,
        input.currentPassword,
        input.password,
      );
      res.clearCookie(cookie, cookieOptions).sendStatus(204);
    },
  );
  router.post("/logout", protect, async (req, res) => {
    await service.revoke(req.actor.id, req.sessionId);
    res.clearCookie(cookie, cookieOptions).sendStatus(204);
  });
  router.post("/logout-all", protect, async (req, res) => {
    await service.revoke(req.actor.id, undefined, "logout_all");
    res.clearCookie(cookie, cookieOptions).sendStatus(204);
  });
  return router;
}
