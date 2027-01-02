// Private review only. The client's state stays in a dedicated Docker volume.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import assert from "node:assert/strict";
import { checkReviewSettings, reviewOrigin } from "./profiles.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const dir = resolve(root, ".state/review");
const read = path => readFileSync(resolve(dir, path), "utf8");
const version = read("current").trim();
assert.match(version, /^[a-z0-9][a-z0-9_.-]{0,63}$/);
const action = process.argv[2];
const options = {cwd: root, encoding: "utf8", env: {...process.env, RELEASE: version}};
const run = (...args) => execFileSync("docker", args, options).trim();
const compose = (...args) => run("compose", "-f", "review-access.yaml", ...args);
const ts = (...args) => compose("exec", "-T", "private", "tailscale", ...args);
const zone = "hnu-review-access_portal";
const gateway = "hnu-review-access-private-1";
const web = "hnu-review-web-1";
const testHost = "hnu-review.check-only.ts.net";
const testing = action === "test";
const settings = parseEnv(read("release.env"));
checkReviewSettings(settings);
assert.equal(settings.MODE, "staging");
assert.equal(settings.DATABASE, "hnu_pilot");
if (action === "stop") {
  compose("--profile", "gate", "stop");
  console.log("Private link stopped. The local LMS is unchanged.");
  process.exit(0);
}
assert.ok(testing || action === "start", "Choose test, start or stop.");
if (!testing) compose("up","--no-build","-d","private");
const status = JSON.parse(ts("status", "--json"));
const access = resolve(dir, "access");
mkdirSync(access, {recursive:true, mode:0o755});
let host, users;
if (testing) {
  assert.equal(status.BackendState, "NeedsLogin");
  assert.deepEqual(JSON.parse(ts("serve", "status", "--json")), {});
  assert.equal(settings.ORIGIN, reviewOrigin(testHost));
  host = testHost;
  users = ["local-check@example.invalid"];
} else {
  assert.equal(status.BackendState, "Running", "Sign in to this private client first.");
  host = status.Self.DNSName.replace(/\.$/, "");
  const origin = reviewOrigin(host);
  assert.notEqual(host, testHost);
  assert.ok(!JSON.parse(ts("serve", "status", "--json")).AllowFunnel, "Public forwarding is forbidden.");
  const owner = status.User[String(status.Self.UserID)]?.LoginName;
  const extra = existsSync(resolve(access, "approved.txt")) ?
    read("access/approved.txt").split(/\r?\n/).map(x=>x.trim()).filter(Boolean) : [];
  users = [...new Set([owner, ...extra])];
  assert.ok(users.every(x=>typeof x === "string" && /^[a-z0-9_.+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(x)),
    "Use exact verified login emails only.");
  if (settings.ORIGIN !== origin) {
    assert.equal(settings.ORIGIN, reviewOrigin(testHost), "Review host changed. Check the network identity first.");
    const paths = ["settings/environment", "Accounts.txt", "release.env"];
    for (const file of paths) {
      const previous = read(file);
      assert.ok(previous.includes(settings.ORIGIN) || previous.includes(origin));
      writeFileSync(resolve(dir,file), previous.replaceAll(settings.ORIGIN,origin), {mode:0o600});
    }
  }
  execFileSync(process.execPath, ["release.mjs","review","up",version], {...options,stdio:"inherit"});
}
const inspect = name => JSON.parse(run("inspect", name))[0];
const app = inspect(web);
assert.equal(app.Config.Labels["com.docker.compose.project"], "hnu-review");
assert.equal(app.State.Health.Status,"healthy");
assert.deepEqual(app.HostConfig.PortBindings, {"8443/tcp":[{HostIp:"127.0.0.1", HostPort:settings.TLS_PORT}]});
const client = inspect(gateway);
assert.equal(client.HostConfig.Privileged,false);
assert.deepEqual(client.HostConfig.PortBindings, {});
assert.equal(run("network","inspect",zone,"--format","{{.Internal}}"),"true");
if (!app.NetworkSettings.Networks[zone])
  run("network","connect","--alias","review-portal",zone,web);
const peers = JSON.parse(run("network","inspect",zone))[0].Containers;
assert.deepEqual(Object.values(peers).map(x=>x.Name).sort(), [gateway,web].sort());
const identities = resolve(access, "identities.conf");
writeFileSync(identities, users.map(user=>'"' + user + '" 1;\n').join(""));
writeFileSync(resolve(access, "host.conf"), 'if ($host != "' + host + '") { return 403; }\n');
compose("up","--no-build","--no-deps","--force-recreate","-d","gate");
function probe(name, hostname, path, expected) {
  const result = spawnSync("docker", ["exec",gateway,"wget","-T","6","-S","-O","/dev/null",
    "--header","Host: " + hostname, ...(name ? ["--header","Tailscale-User-Login: " + name] : []),
    "http://127.0.0.1:8080" + path], options);
  const code = result.stderr.match(/HTTP\/\d\.\d (\d+)/)?.[1] ?? result.stderr.match(/error: (\d+)/)?.[1];
  assert.equal(code, String(expected), "Private gateway check failed for " + path + " (" + code + ")");
}
try {
  probe(null,host,"/login",403);
  probe("unknown@example.invalid",host,"/api/v1/auth/me",403);
  probe(users[0],"wrong.invalid","/login",403);
  probe(users[0],host,"/login",200);
  probe(users[0],host,"/api/v1/auth/me",401);
  probe(users[0],host,"/internal/health",404);
  console.log("Identity, hostname, portal, session boundary and private routes passed.");
} catch (error) {
  compose("stop","gate");
  throw error;
} finally {
  if (testing) {
    compose("stop","gate");
    writeFileSync(identities,"");
  }
}
if (!testing) {
  execFileSync("docker",["exec",gateway,"timeout","-k","2","30","tailscale","serve","--bg","http://127.0.0.1:8080"],
    {...options,stdio:"inherit",timeout:40000});
  const serving = JSON.parse(ts("serve","status","--json"));
  assert.ok(!serving.AllowFunnel);
  assert.equal(serving.Web?.[host + ":443"]?.Handlers?.["/"]?.Proxy, "http://127.0.0.1:8080");
  console.log("Private LMS configured for " + users.length + " approved identities at " + reviewOrigin(host));
}
