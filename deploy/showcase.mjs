// Temporary test site. The connector never joins an application or database network.
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { checkShowcaseSettings } from "./profiles.mjs";

const cwd = fileURLToPath(new URL(".", import.meta.url));
const file = name => resolve(cwd, ".state/showcase", name);
const read = name => readFileSync(file(name), "utf8");
const docker = (...args) => execFileSync("docker", args, { cwd, encoding: "utf8" }).trim();
const compose = (...args) => docker("compose", "-f", "showcase-link.yaml", ...args);
const node = (...args) => execFileSync(process.execPath, args, { cwd, stdio: "inherit" });
const inspect = name => JSON.parse(docker("inspect", name))[0];
const network = "hnu-showcase-link_portal";
const web = "hnu-showcase-web-1";
const tunnel = "hnu-showcase-link-tunnel-1";
const [action, requested] = process.argv.slice(2);
if (!["start", "stop", "status"].includes(action))
  throw Error("Usage: node deploy/showcase.mjs start [built-version] | status | stop");
if (action === "stop") {
  compose("stop", "tunnel");
  console.log("Cloudflare access stopped. Local test data retained.");
  process.exit(0);
}
const current = existsSync(file("current")) ? read("current").trim() : undefined;
const version = requested || current;
assert.match(version ?? "", /^[a-z0-9][a-z0-9_.-]{0,63}$/, "Supply a built version for the first start.");
assert.notEqual(version, "latest");
if (action === "start") {
  docker("image", "inspect", "hnu-web:" + version, "--format", "{{.Id}}");
  if (!existsSync(file("release.env"))) node("init.mjs", "showcase");
}

function getOrigin() {
  const info = inspect(tunnel);
  assert.equal(info.Config.Labels["com.docker.compose.project"], "hnu-showcase-link");
  assert.equal(info.State.Running, true, "Start the temporary link first.");
  const logs = spawnSync("docker", ["logs", "--since", info.State.StartedAt, tunnel], { encoding: "utf8" });
  assert.equal(logs.status, 0);
  return (logs.stdout + logs.stderr).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=\s|$)/)?.[0];
}

function checkLink() {
  const app = inspect(web);
  assert.equal(app.Config.Labels["com.docker.compose.project"], "hnu-showcase");
  assert.equal(app.Config.Image, "hnu-web:" + version);
  assert.equal(app.State.Health.Status, "healthy");
  assert.deepEqual(app.HostConfig.PortBindings, { "8443/tcp": [{ HostIp: "127.0.0.1", HostPort: "18454" }] });
  const bridge = JSON.parse(docker("network", "inspect", network))[0];
  assert.equal(bridge.Internal, true);
  const members = Object.values(bridge.Containers).map(x => x.Name).sort();
  if (members.length === 1 && action === "start") {
    assert.equal(members[0], tunnel);
    docker("network", "connect", "--alias", "showcase-web", network, web);
  } else assert.deepEqual(members, [tunnel, web].sort());
}

const settings = parseEnv(read("release.env"));
if (action === "status") {
  checkShowcaseSettings(settings);
  assert.equal(getOrigin(), settings.ORIGIN);
  checkLink();
  console.log(settings.ORIGIN + "/login");
  process.exit(0);
}
assert(!existsSync(file("settings/demo-login")), "Local demo passwords are not permitted.");
const accounts = Object.entries(JSON.parse(read("settings/demo")));
assert(accounts.length && accounts.every(([email, password]) =>
  /^[a-z0-9.]+@hnu\.test$/.test(email) && /^[a-zA-Z0-9_-]{24}$/.test(password)));
assert.equal(new Set(accounts.map(([, p]) => p)).size, accounts.length);
compose("up", "-d", "--no-build", "tunnel");
try {
  let origin;
  for (let i = 0; i < 45 && !origin; i++) {
    origin = getOrigin();
    if (!origin) await delay(1000);
  }
  checkShowcaseSettings({ ...settings, ORIGIN: origin });
  const changed = settings.ORIGIN !== origin;
  for (const name of ["settings/environment", "Accounts.txt", "release.env"]) {
    const previous = read(name);
    if (previous.includes(origin + (name === "Accounts.txt" ? "/login" : "'"))) continue;
    assert(previous.includes(settings.ORIGIN), "Check the saved origin in " + name);
    writeFileSync(file(name), previous.replace(settings.ORIGIN, origin), { mode: 0o600 });
  }
  const active = docker("ps", "--filter", "name=^/hnu-showcase-web-1$", "--format", "{{.Names}}");
  if (changed || current !== version || active !== web)
    node("release.mjs", "showcase", "up", version);
  node("release.mjs", "showcase", "check", version);
  node("qa-check.mjs", "showcase");
  assert.equal(docker("exec", "hnu-showcase-api-1", "printenv", "WEB_ORIGIN"), origin);
  assert.equal(getOrigin(), origin);
  checkLink();
  console.log("Temporary test login: " + origin + "/login");
  console.log("Private account list: " + file("Accounts.txt"));
} catch (error) {
  compose("stop", "tunnel");
  throw error;
}
