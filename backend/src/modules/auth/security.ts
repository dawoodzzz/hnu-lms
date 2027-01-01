import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { config } from "../../config.ts";
import { unauthorized } from "../../http.ts";

const keyFor = (usage: string) => createHmac("sha256", config.AUTH_SECRET).update(usage).digest();
const key = { access: keyFor("access"), refresh: keyFor("refresh") };
const issuer = "hnu-api";
export const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
export const accessSeconds = 15 * 60;

function derive(password: string, salt: Buffer, legacy: boolean): Promise<Buffer> {
  const options = legacy ? {} : { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, options, (err, hash) => err ? reject(err) : resolve(hash));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, false);
  return ["scrypt-v2", salt.toString("hex"), hash.toString("hex")].join("$");
}

export async function validPassword(password: string, stored: string | null) {
  const [version, salt, expected] = stored?.split("$") ?? [];
  const valid = (version === "scrypt-v2" || version === "scrypt") &&
    salt && /^[a-f0-9]{32}$/.test(salt) && expected && /^[a-f0-9]{128}$/.test(expected);
  // Existing demo accounts use the original Node scrypt cost.
  const hash = await derive(password, valid ? Buffer.from(salt!, "hex") : Buffer.alloc(16), version === "scrypt");
  return Boolean(valid && timingSafeEqual(hash, Buffer.from(expected!, "hex")));
}

export const makeCode = () => randomInt(100_000_000).toString().padStart(8, "0");
export const codeDigest = (id: string, purpose: string, code: string) =>
  createHmac("sha256", keyFor("email-code")).update([id, purpose, code].join(":")).digest("hex");
export const refreshDigest = (token: string) => createHash("sha256").update(token).digest("hex");

type Kind = keyof typeof key;
export async function tokens(userId: string, sessionId: string, expiresAt: Date) {
  const expiration = Math.floor(expiresAt.getTime() / 1000);
  const accessExpiration = Math.min(expiration, Math.floor(Date.now() / 1000) + accessSeconds);
  const sign = (kind: Kind, exp: number) => new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" }).setSubject(userId).setAudience(kind)
    .setIssuer(issuer).setIssuedAt().setExpirationTime(exp).setJti(randomUUID()).sign(key[kind]);
  return {
    accessToken: await sign("access", accessExpiration),
    refreshToken: await sign("refresh", expiration),
    accessExpiresAt: new Date(accessExpiration * 1000), expiresAt,
  };
}

export async function verifyToken(token: string | undefined, kind: Kind) {
  if (!token) throw unauthorized();
  try {
    const { payload } = await jwtVerify(token, key[kind], {
      issuer, audience: kind, algorithms: ["HS256"], typ: "JWT",
      requiredClaims: ["exp", "iat", "sub", "jti", "sid"],
    });
    if (!payload.sub || typeof payload.sid !== "string") throw unauthorized();
    return { userId: payload.sub, id: payload.sid };
  } catch {
    throw unauthorized();
  }
}
