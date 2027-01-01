import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
import { config } from "../../config.ts";
import { audit, type Transaction, type Database } from "../../db.ts";
import { ApiError, unauthorized } from "../../http.ts";
import { identity } from "./access.ts";
import { refreshDigest, sessionLifetime, tokens } from "./security.ts";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const key = config.MFA_KEY ? Buffer.from(config.MFA_KEY, "hex") : null;
const invalid = () =>
  new ApiError(401, "Invalid or expired code. Sign in again if five minutes have passed.");
const clear = { mfaPending: null, mfaChallenge: null, mfaUntil: null };
function encrypt(id: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key!, iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
function decrypt(id: string, value: string) {
  const bytes = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key!, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
}
const otp = (email: string, secret: string) =>
  new TOTP({ issuer: "HNU LMS", label: email, secret, digits: 6, period: 30, algorithm: "SHA1" });
export async function openSession(tx: Transaction, userId: string, mfaVerified = false) {
  const id = randomUUID();
  const pair = await tokens(userId, id, new Date(Date.now() + sessionLifetime));
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: identity });
  await tx.authSession.create({
    data: {
      id,
      userId,
      mfaVerified,
      expiresAt: pair.expiresAt,
      refreshDigest: refreshDigest(pair.refreshToken),
    },
  });
  await audit(tx, userId, "login", id, "auth_session");
  return { pair, user };
}
export async function begin(tx: Transaction, id: string) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id },
    select: { email: true, role: true, mfaSecret: true },
  });
  if (!["SUPER_ADMIN", "FACULTY_ADMIN"].includes(user.role)) return openSession(tx, id);
  if (!key) {
    if (user.mfaSecret) throw unauthorized();
    return openSession(tx, id);
  }
  const challenge = randomBytes(32).toString("hex");
  const secret = user.mfaSecret ? null : new Secret({ size: 20 }).base32;
  const until = new Date(Date.now() + 300000);
  await tx.user.update({
    where: { id },
    data: {
      mfaPending: secret ? encrypt(id, secret) : null,
      mfaChallenge: digest(challenge),
      mfaUntil: until,
    },
    select: { id: true },
  });
  const setup = secret
    ? { secret, qr: await QRCode.toDataURL(otp(user.email, secret).toString(), { margin: 2, width: 224 }) }
    : null;
  return { challenge, setup, expiresAt: until.toISOString() };
}
export async function verifyFactor(db: Database, challenge: string, code: string, reset: boolean) {
  if (!key) throw unauthorized();
  return db.$transaction(async (tx) => {
    const hash = digest(challenge);
    await tx.$queryRaw`SELECT id FROM users WHERE mfa_challenge=${hash} FOR UPDATE`;
    const user = await tx.user.findFirst({
      where: {
        mfaChallenge: hash,
        mfaUntil: { gt: new Date() },
        state: "ACTIVE",
        role: { in: ["SUPER_ADMIN", "FACULTY_ADMIN"] },
      },
      select: { id: true, email: true, mfaSecret: true, mfaStep: true, mfaRecovery: true, mfaPending: true },
    });
    const encrypted = user?.mfaSecret ?? user?.mfaPending;
    if (!user || !encrypted) throw invalid();
    const { id } = user;
    const recovery = digest(code.toUpperCase().replaceAll("-", ""));
    const recovered = !!user.mfaSecret && user.mfaRecovery.includes(recovery);
    if (reset && !recovered) throw invalid();
    let step = user.mfaStep;
    if (!recovered) {
      const now = Date.now();
      const delta = otp(user.email, decrypt(id, encrypted)).validate({
        token: code,
        window: 1,
        timestamp: now,
      });
      if (delta === null) throw invalid();
      const next = BigInt(Math.floor(now / 30000) + delta);
      if (step !== null && next <= step) throw invalid();
      step = next;
    }
    if (reset) {
      await tx.authSession.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.user.update({
        where: { id },
        data: { ...clear, mfaSecret: null, mfaStep: null, mfaRecovery: [] },
        select: { id: true },
      });
      await audit(tx, id, "mfa_reset", id);
      return null;
    }
    const recoveryCodes = user.mfaSecret
      ? undefined
      : Array.from({ length: 8 }, () =>
          randomBytes(10).toString("hex").toUpperCase().match(/.{4}/g)!.join("-"),
        );
    const remaining =
      recoveryCodes?.map((c) => digest(c.replaceAll("-", ""))) ??
      user.mfaRecovery.filter((c) => c !== recovery);
    await tx.user.update({
      where: { id },
      data: { ...clear, mfaStep: step, mfaRecovery: remaining, mfaSecret: encrypted },
      select: { id: true },
    });
    await audit(tx, id, recoveryCodes ? "mfa_enabled" : recovered ? "mfa_recovery_used" : "mfa_verified", id);
    return { ...(await openSession(tx, id, true)), recoveryCodes };
  });
}
