import type { Database } from "./db.ts";

const reserved = (name: string) =>
  /(^|\.)(localhost|test|invalid|example|example\.(com|org|net))$/i.test(
    name.replace(/\.$/, ""),
  );

export function checkProductionSettings(
  settings: {
    WEB_ORIGIN: string;
    SMTP_HOST: string;
    SMTP_FROM: string;
    DATABASE_URL: string;
    MFA_KEY?: string;
    AUTH_SECRET: string;
    GRADING_OFFLINE: boolean;
    RECOVERY: boolean;
  },
  domains: Set<string>,
) {
  const site = new URL(settings.WEB_ORIGIN);
  const database = new URL(settings.DATABASE_URL);
  const validHost = (name: string) =>
    !reserved(name) && !/^(?:127\.|0\.0\.0\.0$|\[?::1\]?$)/i.test(name);
  const restore =
    settings.RECOVERY &&
    settings.GRADING_OFFLINE &&
    settings.WEB_ORIGIN === "https://localhost:8459" &&
    settings.SMTP_HOST === "disabled.invalid";
  if (settings.RECOVERY && !restore)
    throw Error("Recovery must remain isolated.");
  if (
    (!restore &&
      (site.protocol !== "https:" ||
        !validHost(site.hostname) ||
        !site.hostname.includes(".") ||
        !validHost(settings.SMTP_HOST.trim()))) ||
    !validHost(settings.SMTP_FROM.split("@").at(-1)!) ||
    !domains.size ||
    [...domains].some(
      (name) =>
        !validHost(name) || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(name),
    )
  )
    throw Error(
      "Production requires an HTTPS domain and non-demo email settings.",
    );
  if (
    database.pathname !== "/hnu_live" ||
    !settings.MFA_KEY ||
    settings.MFA_KEY === settings.AUTH_SECRET
  )
    throw Error(
      "Production requires a separate live database and independent authentication secrets.",
    );
}

// Fail closed on a mistakenly restored pilot. Never modify or reset the suspected dataset.
export async function checkProductionData(db: Database) {
  const [pilot, account] = await Promise.all([
    db.auditEvent.findFirst({
      where: { action: "ise_pilot_v1" },
      select: { id: true },
    }),
    db.user.findFirst({
      where: { email: { endsWith: ".test", mode: "insensitive" } },
      select: { id: true },
    }),
  ]);
  if (pilot || account)
    throw Error("Demo data detected in the live database. Startup stopped.");
}
