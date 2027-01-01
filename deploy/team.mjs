// Operate only the private, loopback team copy. Never infer a live or demo target.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { readFileSync, realpathSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { checkLocalVault } from "./vault.mjs";
import { localPort } from "./profiles.mjs";
import { localDemoLogin } from "./local-demo-login.mjs";

const root = fileURLToPath(new URL("./", import.meta.url));
const dir = resolve(root, ".state/team");
const read = file => readFileSync(resolve(dir, file), "utf8").trim();
const action = process.argv[2] || "check";
if (!["start", "stop", "check", "backup"].includes(action))
  throw Error("Choose start, stop, check or backup.");
const config = parseEnv(read("release.env"));
const version = read("current");
assert.match(version, /^[a-z0-9][a-z0-9_.-]{0,63}$/);
assert.equal(config.ORIGIN, "https://localhost:" + localPort("team"));
assert.equal(config.BIND_HOST, "127.0.0.1");
assert.equal(config.MODE, "staging");
assert.equal(config.DATABASE, "hnu_pilot");
assert.equal(config.GRADING_OFFLINE, "true");
assert.equal(config.SMTP_HOST, "mail");
assert.equal(config.DOMAINS, "hnu.test");
assert.equal(realpathSync(resolve(root, config.DIR)), realpathSync(dir));
checkLocalVault(root, dir, config.VAULT);
const node = (...args) => execFileSync(process.execPath, args, { cwd: root, stdio: "inherit" });
const docker = (...args) => execFileSync("docker", args, { cwd: root, encoding: "utf8" }).trim();
if (action !== "check") node("release.mjs", "team", action === "start" ? "up" : action, version);
if (action === "stop") {
  console.log("Local team copy stopped. Its data and the original demo are preserved.");
  process.exit(0);
}
node("release.mjs", "team", "check", version);
node("qa-check.mjs", "team");
const summary = JSON.parse(read(version + ".json"));
const expected = new Map([["web", "8443/tcp"], ["mail", "8025/tcp"]]);
for (const service of ["web", "mail", "db", "api", "grader", "scanner", "backup", "monitor"]) {
  const id = "hnu-team-" + service + "-1";
  const template = "{{.State.Running}}|{{.Image}}|{{json .NetworkSettings.Ports}}";
  const [running, image, raw] = docker("inspect", id, "--format", template).split("|");
  assert.equal(running, "true", service + " is not running");
  const base = { monitor: "api", backup: "db" }[service] || service;
  if (summary.images[base]) assert.equal(image, summary.images[base], "Unexpected image for " + service);
  const published = Object.entries(JSON.parse(raw) || {}).filter(([, binding]) => binding?.length);
  const wanted = expected.get(service);
  const hostPort = service === "web" ? config.TLS_PORT : config.MAIL_PORT;
  assert.deepEqual(published, wanted ? [[wanted, [{ HostIp: "127.0.0.1", HostPort: hostPort }]]] : [],
    "Unexpected port publishing on " + service);
}
const health = JSON.parse(docker("exec", "hnu-team-api-1", "node", "-e",
  "fetch('http://127.0.0.1:4000/internal/health').then(r=>r.json()).then(h=>console.log(JSON.stringify(h)))"));
assert.deepEqual(health.faults, [], "Check local service alerts");
assert.equal(health.scanner, true);
assert.ok(health.backupAt && Date.now() - Date.parse(health.backupAt) < 900000, "Backup is stale");
const points = readdirSync(resolve(dir, "vault/points")).filter(n => /^hnu_\d{8}_\d{6}_\d+$/.test(n)).sort();
assert.ok(points.length, "No local recovery point");
const cert = new X509Certificate(read("settings/web.crt"));
assert.ok(cert.checkHost("localhost") && Date.parse(cert.validTo) > Date.now(), "Local certificate expired");
const passwords = JSON.parse(read("settings/demo"));
const localPassword = localDemoLogin("team", config.ORIGIN);
const accounts = Object.entries(passwords);
const seed = JSON.parse(readFileSync(resolve(root, "../docs/data/HNU-ISE-Pilot.demo.json"), "utf8"));
assert.equal(accounts.length, seed.staff.length + seed.students.length);
assert.equal(new Set(Object.values(passwords)).size, accounts.length);
const accountSheet = new Set(read("Accounts.txt").split(/\r?\n/));
for (const { role = "STUDENT", email } of [...seed.staff, ...seed.students]) {
  assert.ok(/^[A-Za-z0-9_-]{24}$/.test(passwords[email] ?? ""), "Invalid pilot password file");
  assert.ok(accountSheet.has([role, email, localPassword ?? passwords[email]].join(" | ")), "Local account list mismatch");
}
console.log("Verified " + version + " on " + config.ORIGIN + "/login. Local access only.");
console.log(accounts.length + (localPassword ? " accounts using a local-only password. Keep this copy private." : " distinct initial logins."));
console.log("Scanner and local backups OK. Cloud grading isolated.");
console.log("Latest recovery point " + points.at(-1));
console.log("Local certificate fingerprint (SHA-256) " + cert.fingerprint256);
