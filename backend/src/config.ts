import "dotenv/config";
import { z } from "zod";
import {checkProductionSettings} from "./production.ts";

const settings = z.object({
  RECOVERY: z.enum(["true","false"]).default("false").transform(s => s === "true"),
  GRADING_OFFLINE: z.enum(["true", "false"]).default(process.env.NODE_ENV === "production" ? "true" : "false").transform(s => s === "true"),
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  TRUSTED_PROXY: z.ipv4().optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(60).default(10),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  ATTENDANCE_CAMPUS: z.string().optional(),
  MATERIALS_DIR: z.string().min(1).default("storage/materials"),
  WEB_ORIGIN: z.url().default("http://localhost:5173"),
  DATABASE_URL: z.url(),
  MFA_KEY: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  CLAMD_HOST: z.string().min(1).optional(),
  CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  STORAGE_MB: z.coerce.number().int().positive().default(5120),
  AUTH_SECRET: z.string().min(48),
  UNIVERSITY_DOMAINS: z.string().default("hnu.test"),
  SMTP_HOST: z.string().default("127.0.0.1"),
  SMTP_PORT: z.coerce.number().int().positive().default(3025),
  SMTP_FROM: z.email().default("no-reply@hnu.test"),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
});
const result = settings.safeParse(process.env);
if (!result.success) {
  throw new Error("Invalid configuration: " + result.error.issues.map(i => i.path.join(".")).join(", "));
}
export const config = result.data;
export const production = config.NODE_ENV === "production";
export const deployed = production || config.NODE_ENV === "staging";
if (deployed) {
  if (!config.MFA_KEY || !config.CLAMD_HOST) throw Error("Deployment requires administrator MFA and a file scanner.");
  const db = new URL(config.DATABASE_URL);
  if (db.protocol !== "postgresql:" || db.searchParams.get("sslmode") !== "verify-full" ||
      !db.searchParams.get("sslrootcert") || !config.WEB_ORIGIN.startsWith("https://") || !config.TRUSTED_PROXY) {
    throw Error("Deployment requires verified PostgreSQL TLS, HTTPS and a known proxy.");
  }
}
export const domains = new Set(config.UNIVERSITY_DOMAINS.toLowerCase().split(",").map(x => x.trim()).filter(Boolean));
if (!domains.size || new URL(config.WEB_ORIGIN).origin !== config.WEB_ORIGIN ||
    Boolean(config.SMTP_USER) !== Boolean(config.SMTP_PASSWORD)) {
  throw new Error("Check the allowed domains, web origin and SMTP credentials.");
}
if (production) checkProductionSettings(config,domains);
