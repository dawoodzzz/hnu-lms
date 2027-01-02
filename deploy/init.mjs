import { mkdirSync, existsSync, writeFileSync, chmodSync, copyFileSync, readFileSync } from "node:fs";
import { profiles, localPort, reviewOrigin } from "./profiles.mjs";
import { liveStorageMode } from "./vault.mjs";
import { checkLiveInputs, checkCertificate } from "./live-check.mjs";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const name = process.argv[2] ?? "demo";
if (!profiles.includes(name)) throw Error("Choose " + profiles.join(", "));
const live = name === "live";
const launch = name === "launch";
const index = profiles.indexOf(name);
const port = live ? 443 : localPort(name);
const review = name === "review";
const origin = review ? reviewOrigin(process.env.HNU_REVIEW_HOST) :
  launch ? "https://portal.hnu.internal:" + port :
  live ? "https://" + process.env.HNU_DOMAIN : "https://localhost:" + port;
const dir = resolve(root, ".state", name);
const privateRoot = resolve(root, ".state");
if (!existsSync(privateRoot)) {
  mkdirSync(privateRoot, { mode: 0o700 });
  if (process.platform === "win32") {
    const sid = execFileSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], { encoding: "utf8" }).match(
      /S-1-5-[0-9-]+/,
    )?.[0];
    if (!sid) throw Error("Cannot determine Windows user.");
    execFileSync("icacls.exe", [
      privateRoot,
      "/grant:r",
      "*" + sid + ":(OI)(CI)F",
      "*S-1-5-18:(OI)(CI)F",
      "*S-1-5-32-544:(OI)(CI)F",
      "/inheritance:r",
    ]);
  }
}
const settings = resolve(dir, "settings");
const keys = resolve(dir, "keys");
const target = resolve(dir, "release.env");
if (existsSync(target)) throw Error("Already configured. Existing secrets will not be overwritten.");
if (live) {
  checkLiveInputs(process.env);
  if (process.platform !== "linux") throw Error("Live deployment requires a Linux host.");
  checkCertificate(process.env.HNU_CERT, process.env.HNU_KEY, process.env.HNU_DOMAIN);
}
const storage = live ? liveStorageMode(process.env) : "local";
const vault = storage === "mount" ? resolve(process.env.HNU_VAULT) : resolve(dir, "vault");
if (storage === "mount" && !existsSync(vault)) throw Error("Configured backup mount is missing.");
for (const path of [dir, settings, keys, ...(storage === "mount" ? [] : [vault])])
  mkdirSync(path, { recursive: true, mode: 0o700 });
function save(file, data, mode = 0o600) {
  writeFileSync(file, data, { flag: "wx", mode });
}
if (live && storage === "local") save(resolve(vault, ".hnu-local-vault"), "HNU live local storage\n");
for (const key of ["owner", "runtime", "migrator", "auth"])
  save(resolve(settings, key), randomBytes(36).toString("hex"));
if (live) save(resolve(settings, "grading"), randomBytes(32).toString("hex"));
if (name === "team" || review || name === "showcase") {
  const pilot = JSON.parse(readFileSync(resolve(root, "../docs/data/HNU-ISE-Pilot.demo.json"), "utf8"));
  const people = [...pilot.staff, ...pilot.students];
  const passwords = Object.fromEntries(people.map(({ email }) => [email, randomBytes(18).toString("base64url")]));
  if (pilot.productionReady !== false || Object.keys(passwords).length !== people.length ||
      !people.every(({ email }) => /^[a-z0-9.]+@hnu\.test$/.test(email)))
    throw Error("Only fictional, unique pilot accounts are allowed.");
  save(resolve(settings, "demo"), JSON.stringify(passwords));
  save(resolve(dir, "Accounts.txt"), "\ufeff" + [
    "HNU | " + (review ? "Private review" : name === "showcase" ? "Temporary showcase" : "Local team rehearsal") + " | " + origin + "/login",
    "Private initial passwords. Give a tester only their assigned row. Keep this file on this computer.",
    "Administrators must set up MFA on first sign-in. Password changes do not update this file.",
    "", "Role | Email | Initial password",
    ...people.map(({ role = "STUDENT", email }) => [role, email, passwords[email]].join(" | ")), "",
  ].join("\r\n"));
} else if (!live && !launch) save(resolve(settings, "demo"), randomBytes(15).toString("hex"));
for (const key of ["archive", "files-pass"]) save(resolve(keys, key), randomBytes(40).toString("hex"));
save(resolve(settings, "mfa"), randomBytes(32).toString("hex"), 0o644);
chmodSync(resolve(settings, "mfa"), 0o644);
save(resolve(settings, "smtp"), live ? process.env.HNU_SMTP_PASSWORD || "" : "");
const ssl = (...args) => execFileSync("openssl", args, { cwd: settings, stdio: ["ignore", "pipe", "pipe"] });
ssl(
  "req",
  "-x509",
  "-newkey",
  "rsa:3072",
  "-nodes",
  "-days",
  "1825",
  "-subj",
  "/CN=HNU private database " + name,
  "-keyout",
  "../keys/db-ca.key",
  "-out",
  "ca.crt",
  "-addext",
  "basicConstraints=critical,CA:TRUE",
);
ssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=db", "-keyout", "db.key", "-out", "db.csr");
save(
  resolve(settings, "extensions"),
  "subjectAltName=DNS:db\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n",
);
ssl(
  "x509",
  "-req",
  "-in",
  "db.csr",
  "-CA",
  "ca.crt",
  "-CAkey",
  "../keys/db-ca.key",
  "-CAcreateserial",
  "-days",
  "365",
  "-extfile",
  "extensions",
  "-out",
  "db.crt",
);
if (live) {
  copyFileSync(process.env.HNU_CERT, resolve(settings, "web.crt"));
  copyFileSync(process.env.HNU_KEY, resolve(settings, "web.key"));
} else {
  ssl(
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "120",
    "-subj",
    "/CN=localhost",
    "-keyout",
    "web.key",
    "-out",
    "web.crt",
    "-addext",
    "subjectAltName=DNS:localhost,IP:127.0.0.1" + (launch ? ",DNS:portal.hnu.internal,DNS:mail.hnu.internal" : ""),
    "-addext",
    "basicConstraints=CA:FALSE",
    "-addext",
    "extendedKeyUsage=serverAuth",
  );
}
const vars = {
  MODE: live || launch ? "production" : "staging",
  DATABASE: live || launch ? "hnu_live" : "hnu_pilot",
  DIR: "./.state/" + name,
  VAULT_MODE: storage,
  VAULT: storage === "mount" ? vault.replaceAll("\\", "/") : "./.state/" + name + "/vault",
  BIND_HOST: live ? "0.0.0.0" : "127.0.0.1",
  TLS_PORT: port,
  MAIL_PORT: 18026 + index,
  EDGE_IP: "172.29." + (70 + index) + ".10",
  EDGE_NET: "172.29." + (70 + index) + ".0/24",
  ORIGIN: origin,
  DOMAINS: live ? process.env.HNU_DOMAINS : launch ? "hnu.internal" : "hnu.test",
  SMTP_HOST: live ? process.env.HNU_SMTP_HOST : launch ? "mail.hnu.internal" : "mail",
  SMTP_PORT: live ? process.env.HNU_SMTP_PORT || 587 : 1025,
  ALERT_TO: live ? process.env.HNU_ALERT_TO : launch ? "alerts@hnu.internal" : "alerts@hnu.test",
  SMTP_FROM: live ? process.env.HNU_FROM : launch ? "no-reply@hnu.internal" : "no-reply@hnu.test",
  SMTP_USER: live ? process.env.HNU_SMTP_USER || "" : "",
  DB_POOL_MAX: 10,
  GRADING_OFFLINE: name === "demo" ? "false" : "true",
  ATTENDANCE_CAMPUS: live ? (process.env.HNU_ATTENDANCE_CAMPUS || "off") : launch ? "off" : "",
};
const content =
  Object.entries(vars)
    .map(([k, v]) => {
      if (/[\n\r'#$]/.test(String(v))) throw Error("Invalid setting " + k);
      return k + "='" + v + "'";
    })
    .join("\n") + "\n";
save(target, content);
save(resolve(settings, "environment"), content);
// Local Compose implements file secrets as bind mounts. The parent directory stays private.
for (const key of [
  "auth",
  "runtime",
  "migrator",
  "smtp",
  "web.key",
  "ca.crt",
  "db.crt",
  "web.crt",
  ...(live ? ["grading"] : []),
  ...(live || launch ? [] : ["demo"]),
])
  chmodSync(resolve(settings, key), 0o644);
if (name === "demo") await import("./demo-access.mjs");
console.log("Prepared " + name + " at " + vars.ORIGIN + ". Keep .state private. Escrow keys separately.");
