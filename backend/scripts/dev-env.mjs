import { randomBytes } from "node:crypto";
import { appendFile, readFile, writeFile } from "node:fs/promises";

const port = Number(process.env.POSTGRES_PORT ?? 5432);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid POSTGRES_PORT");
const password = () => randomBytes(24).toString("hex");
const appPassword = password();
const authSecret = "AUTH_SECRET=" + randomBytes(48).toString("hex");
const contents = [
  authSecret,
  `POSTGRES_PORT=${port}`,
  `POSTGRES_PASSWORD=${password()}`,
  `HNU_DB_PASSWORD=${appPassword}`,
  `HNU_DEMO_PASSWORD=${password()}`,
  `DATABASE_URL="postgresql://hnu:${appPassword}@127.0.0.1:${port}/hnu_dev?schema=public"`,
  "",
].join("\n");
try {
  await writeFile(new URL("../.env", import.meta.url), contents, { flag: "wx", mode: 0o600 });
  console.log("Created backend/.env for local PostgreSQL.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  const file = new URL("../.env", import.meta.url);
  if (!/^\s*AUTH_SECRET\s*=/m.test(await readFile(file, "utf8"))) {
    await appendFile(file, "\n" + authSecret + "\n");
    console.log("Added a local AUTH_SECRET without changing existing settings.");
  }
}
