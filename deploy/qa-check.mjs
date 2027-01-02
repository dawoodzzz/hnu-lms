// Read-only release assertions for local single-host profiles. No credentials or provider calls.
import { request } from "node:https";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parseEnv } from "node:util";
import { localPort, checkReviewSettings, checkShowcaseSettings } from "./profiles.mjs";

const name = process.argv[2];
const port = localPort(name);
const read = (file) =>
  readFileSync(new URL(".state/" + name + "/" + file, import.meta.url), "utf8");
const settings = parseEnv(read("release.env"));
assert.equal(settings.MODE, "staging");
if (name === "review") checkReviewSettings(settings);
const origin = "https://localhost:" + (name === "review" ? settings.TLS_PORT : port);
if (name === "showcase") checkShowcaseSettings(settings);
else if (name !== "review") assert.equal(settings.ORIGIN, origin);
const ca = read("settings/web.crt");
function get(path) {
  return new Promise((resolve, reject) => {
    const req = request(
      origin + path,
      { ca, family: 4, method: "GET", timeout: 12000 },
      (res) => {
        const chunks = [];
        res.on("data", (part) => chunks.push(part));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(Error("Local HTTPS timed out.")));
    req.end();
  });
}
for (const path of [
  "/login",
  "/home",
  "/profile",
  "/security",
  "/registration",
  "/teaching",
  "/results",
]) {
  const { status, headers, body } = await get(path);
  assert.equal(status, 200, path);
  assert.match(body, /id="hnu-portal"/);
  assert.equal(headers["x-frame-options"], "DENY");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.equal(headers["x-content-type-options"], "nosniff");
  for (const clause of [
    "frame-ancestors 'none'",
    "object-src 'none'",
    "form-action 'self'",
    "base-uri 'none'",
    "script-src 'self'",
    "connect-src 'self'",
  ])
    assert(
      headers["content-security-policy"]
        .split(";")
        .map((c) => c.trim())
        .includes(clause),
      clause,
    );
  for (const permission of [
    "camera=(self)",
    "geolocation=(self)",
    "microphone=()",
  ])
    assert(headers["permissions-policy"].includes(permission));
  assert(!headers["set-cookie"]);
}
for (const path of ["/internal/health", "/storage/materials", "/ready"]) {
  assert.equal((await get(path)).status, 404, path);
}
for (const path of [
  "/auth/me",
  "/auth/sessions",
  "/security",
  "/admin/grading",
  "/offerings",
]) {
  const response = await get("/api/v1" + path);
  assert.equal(response.status, 401, path);
  assert.match(response.headers["cache-control"], /no-store/);
  assert(response.headers["x-request-id"]);
  assert.equal(JSON.parse(response.body).code, "UNAUTHORIZED");
  assert(!response.headers["set-cookie"]);
}
if (name !== "demo") {
  for (const service of ["api", "grader"]) {
    const value = execFileSync(
      "docker",
      [
        "exec",
        "hnu-" + name + "-" + service + "-1",
        "printenv",
        "GRADING_OFFLINE",
      ],
      { encoding: "utf8" },
    ).trim();
    assert.equal(value, "true", "Tests require cloud grading to be offline");
  }
  const networks = JSON.parse(
    execFileSync(
      "docker",
      [
        "inspect",
        "hnu-" + name + "-grader-1",
        "--format",
        "{{json .NetworkSettings.Networks}}",
      ],
      { encoding: "utf8" },
    ),
  );
  assert(Object.keys(networks).length > 0);
  for (const network of Object.keys(networks)) {
    const internal = execFileSync(
      "docker",
      ["network", "inspect", network, "--format", "{{.Internal}}"],
      { encoding: "utf8" },
    ).trim();
    assert.equal(
      internal,
      "true",
      "An isolated worker must have no external network",
    );
  }
}
console.log(
  "HTTPS portal, browser policy, private operations and sign-in checks passed on " +
    name +
    ".",
);
