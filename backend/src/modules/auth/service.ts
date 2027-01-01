import { begin } from "./secondFactor.ts";
import { config } from "../../config.ts";
import { signal } from "../../scanner.ts";
import { audit, type Database } from "../../db.ts";
import { ApiError, unauthorized } from "../../http.ts";
import type { TokenPurpose } from "../../generated/prisma/client.ts";
import type { Mailer } from "./mail.ts";
import { identity } from "./access.ts";
import { codeDigest, hashPassword, makeCode, refreshDigest,
  tokens, validPassword, verifyToken } from "./security.ts";

const invalidCode = () => new ApiError(400, "Invalid or expired verification code.");
const clearCode = { tokenDigest: null, tokenPurpose: null, tokenExpiresAt: null };

export function authService(db: Database, send: Mailer) {
  async function login(email: string, password: string) {
    const user = await db.user.findUnique({ where: { email }, select: { ...identity, passwordHash: true } });
    const matches = await validPassword(password, user?.passwordHash ?? null);
    if (!user || user.state !== "ACTIVE" || !matches) {
      if (user) await audit(db, user.id, "login_failed", user.id);
      throw new ApiError(401, "Incorrect email or password.");
    }
    return db.$transaction(async tx => {
      // A concurrent password reset must not leave an authenticated session behind.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
      const current = await tx.user.findFirst({
        where: { id: user.id, passwordHash: user.passwordHash, state: "ACTIVE" }, select: { id: true },
      });
      if (!current) throw unauthorized();
      return begin(tx,user.id);
    });
  }

  async function rotate(token: string | undefined, expectedUserId?: string) {
    const claims = await verifyToken(token, "refresh");
    // A stale tab must never retry an action using a different account's cookie.
    if (expectedUserId && claims.userId !== expectedUserId) throw unauthorized();
    const session = await db.authSession.findFirst({
      where: { ...claims, revokedAt: null, expiresAt: { gt: new Date() }, user: { state: "ACTIVE" } },
      select: { expiresAt: true, mfaVerified:true, user:{select:{role:true}} },
    });
    if (!session || (config.MFA_KEY && !session.mfaVerified && ["SUPER_ADMIN","FACULTY_ADMIN"].includes(session.user.role))) throw unauthorized();
    const pair = await tokens(claims.userId, claims.id, session.expiresAt);
    const updated = await db.authSession.updateMany({
      where: { ...claims, revokedAt: null, refreshDigest: refreshDigest(token!),
        expiresAt: { gt: new Date() }, user: { state: "ACTIVE" } },
      data: { refreshDigest: refreshDigest(pair.refreshToken) },
    });
    if (!updated.count) {
      // A previously issued, correctly signed refresh token was used twice.
      await revoke(claims.userId, claims.id, "refresh_reuse");
      throw unauthorized();
    }
    return pair;
  }

  async function revoke(userId: string, id?: string, action = "logout") {
    await db.$transaction(async tx => {
      await tx.authSession.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(tx, userId, action, id ?? userId, id ? "auth_session" : "user");
    });
  }

  async function requestCode(email: string, purpose: TokenPurpose, universityId?: string) {
    const state = purpose === "ACTIVATION" ? "INVITED" : "ACTIVE";
    const user = await db.user.findFirst({
      where: { email, state },
      select: { id: true, role: true, employeeNo: true, student: { select: { studentNo: true } } },
    });
    if (!user) return;
    if (purpose === "ACTIVATION") {
      const expected = user.role === "STUDENT" ? user.student?.studentNo : user.employeeNo;
      if (!expected || universityId !== expected) return;
    }
    const code = makeCode();
    const digest = codeDigest(user.id, purpose, code);
    const issued = await db.user.updateMany({
      where: { id: user.id, state, email },
      data: { tokenDigest: digest, tokenPurpose: purpose, tokenExpiresAt: new Date(Date.now() + 600_000) },
    });
    if (!issued.count) return;
    try {
      await send(email, purpose, code);
    } catch {
      await db.user.updateMany({ where: { id: user.id, tokenDigest: digest }, data: clearCode });
      signal("mail");
      console.error("Verification delivery failed. Check SMTP settings.");
    }
  }

  async function confirm(email: string, purpose: TokenPurpose, code: string, password: string) {
    const state = purpose === "ACTIVATION" ? "INVITED" : "ACTIVE";
    const user = await db.user.findFirst({ where: { email, state, tokenPurpose: purpose }, select: { id: true } });
    if (!user) throw invalidCode();
    const tokenDigest = codeDigest(user.id, purpose, code);
    const passwordHash = await hashPassword(password);
    await db.$transaction(async tx => {
      const changed = await tx.user.updateMany({
        where: { id: user.id, email, state, tokenDigest, tokenPurpose: purpose, tokenExpiresAt: { gt: new Date() } },
        data: { ...clearCode, passwordHash, state: "ACTIVE",
          ...(purpose === "ACTIVATION" ? { verifiedAt: new Date() } : {}) },
      });
      if (changed.count !== 1) throw invalidCode();
      await tx.authSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(tx, user.id, purpose === "ACTIVATION" ? "account_activated" : "password_reset", user.id);
    });
  }

  async function changePassword(id: string, current: string, password: string) {
    const user = await db.user.findUniqueOrThrow({ where: { id }, select: { passwordHash: true } });
    if (!await validPassword(current, user.passwordHash)) throw unauthorized();
    const passwordHash = await hashPassword(password);
    await db.$transaction(async tx => {
      const changed = await tx.user.updateMany({
        where: { id, passwordHash: user.passwordHash, state: "ACTIVE" },
        data: { ...clearCode, passwordHash },
      });
      if (!changed.count) throw unauthorized();
      await tx.authSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(tx, id, "password_changed", id);
    });
  }
  return { login, rotate, requestCode, confirm, revoke, changePassword };
}
