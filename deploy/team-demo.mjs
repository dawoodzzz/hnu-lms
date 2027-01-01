// Local staging only. Onboarding details live outside every image and source snapshot.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes, scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { parseEnv } from "node:util";
import { localDemoLogin } from "./local-demo-login.mjs";
import assert from "node:assert/strict";
const project = process.argv[2];
if (!["demo", "security"].includes(project)) throw Error("Local pilots only");
const file = (p) => new URL("./.state/" + project + "/" + p, import.meta.url);
const origin = parseEnv(readFileSync(file("release.env"), "utf8")).ORIGIN;
assert.match(origin, /^https:\/\/localhost:84\d\d$/);
const roster = JSON.parse(readFileSync(file("../team-names.json"), "utf8"));
const roles = {
  student: "STUDENT",
  doctor: "DOCTOR",
  ta: "TA",
  faculty: "FACULTY_ADMIN",
  root: "SUPER_ADMIN",
};
assert.equal(roster.length, 17);
const location = file("Team-Accounts.txt");
const prior = existsSync(location) ? readFileSync(location, "utf8") : null;
const localPassword = localDemoLogin(project, origin);
if (localPassword && !prior) throw Error("Restore the local team account list before verifying it.");
const lines =
  prior?.split(/\r?\n/).filter((line) => line.includes("@hnu.test")) ?? [];
if (prior && lines.length !== roster.length)
  throw Error("Keep the original private credentials file intact.");
const generated = [];
const people = roster.map(([ref, role, nameEn, nameAr, alias], i) => {
  const group = ref.replace(/\d+$/, "");
  if (
    roles[group] !== role ||
    !/^[a-z]+[1-5]$/.test(ref) ||
    !/^[-a-z.]+$/.test(alias) ||
    [nameEn, nameAr].some((n) => !n || /[|\r\n]/.test(n))
  )
    throw Error("Invalid pilot roster");
  const email = "team." + alias + "@hnu.test";
  const password = prior
    ? lines[i].split(" | ").at(-1)
    : randomBytes(21).toString("base64url");
  const line = [role, nameEn, email, password].join(" | ");
  if (prior && (line !== lines[i] || (localPassword ? password !== localPassword : password.length < 24)))
    throw Error("Credentials do not match the original roster");
  generated.push(line);
  if (localPassword) return { ref, role, nameEn, nameAr, email };
  const salt = randomBytes(16);
  const passwordHash = [
    "scrypt",
    salt.toString("hex"),
    scryptSync(password, salt, 64).toString("hex"),
  ].join("$");
  return { ref, role, nameEn, nameAr, email, passwordHash };
});
if (new Set(people.map((p) => p.email)).size !== people.length)
  throw Error("Duplicate account");
if (!prior) {
  writeFileSync(
    location,
    [
      "HNU · Team demo only · " + origin + "/login",
      "Local test identities. Keep this file private. Never use these passwords on university services.",
      "Students, faculty administrators and super administrators have separate sign-ins.",
      "Admin first sign-in requires an authenticator. Save the recovery codes privately.",
      "Advisors are doctors. Group A · section 1 · ISE Team Lab.",
      "Student 5 can request Systems and Networks Security and join the Machine Learning waitlist.",
      "Role | Display name | Demo email | Password",
      "",
      ...generated,
      "",
    ].join("\r\n"),
    { flag: "wx", mode: 0o600 },
  );
}
const run = spawnSync(
  "docker",
  ["exec", "-i", "hnu-" + project + "-api-1", "node", "--input-type=module"],
  {
    input:
      "const people=" +
      JSON.stringify(people) +
      ";const hasFile=" +
      !!prior +
      ";\n" +
      readFileSync(new URL("./team-insert.mjs", import.meta.url), "utf8"),
    encoding: "utf8",
    windowsHide: true,
    timeout: 90000,
  },
);
if (run.status !== 0)
  throw Error(
    "Demo addition stopped. " +
      (run.stdout?.match(/SAFE_ERROR: [a-zA-Z_0-9]+/)?.[0] ??
        "Check the local pilot environment."),
  );
console.log(
  project +
    " · " +
    (prior ? "verified existing team accounts" : "added demo cohort") +
    " · " +
    people.length +
    " private credentials",
);
