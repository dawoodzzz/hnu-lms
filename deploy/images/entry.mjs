import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const secret = key => readFileSync("/run/secrets/" + key, "utf8").trim();
const task = process.argv[2];
const migration = task === "migrate";
const mode = process.env.NODE_ENV;
const name = process.env.POSTGRES_DB;
if (!["production","staging"].includes(mode) || name !== (mode === "production" ? "hnu_live" : "hnu_pilot"))
  throw Error("Database and deployment mode do not match.");
if (task === "pilot" && mode !== "staging") throw Error("Pilot data is restricted to staging.");
const role = migration ? "hnu_migrate" : "hnu_app";
const pass = encodeURIComponent(secret(migration ? "migrator" : "runtime"));
process.env.DATABASE_URL = "postgresql://" + role + ":" + pass + "@db:5432/" + name + "?sslmode=verify-full&sslrootcert=/run/secrets/db-ca";
if (migration) {
  for (const name of ["db:deploy","db:status"]) execFileSync("npm", ["run",name], {stdio:"inherit"});
  await import("./verify.mjs");
} else if (["serve","pilot","invite"].includes(task)) {
  process.env.MFA_KEY=secret("mfa");
  process.env.AUTH_SECRET = secret("auth");
  if (process.env.SMTP_USER) process.env.SMTP_PASSWORD = secret("smtp");
  if (task === "pilot") await import("./pilot/seed.mjs");
  else if (task === "invite") await import("./dist/invite.js");
  else await import("./dist/server.js");
} else throw Error("Unknown service task");
