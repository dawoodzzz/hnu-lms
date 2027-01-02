import { randomBytes } from "node:crypto";
// A release is built once. Deployment and rollback only consume tagged local images.
import { execFileSync } from "node:child_process";
import { chownSync, mkdirSync, chmodSync, existsSync, readFileSync, writeFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { resolve } from "node:path";
import { request } from "node:https";
import { profiles, localPort, checkReviewSettings, checkLaunchSettings, checkShowcaseSettings } from "./profiles.mjs";
import { checkLocalVault, prepareVaultAccess } from "./vault.mjs";
import { checkLiveDirectory, checkPromotion } from "./live-check.mjs";
import { renewWebCertificate } from "./renew-tls.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const [name, action, version, arg] = process.argv.slice(2);
if (
  !profiles.includes(name) ||
  !version ||
  !/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(version) ||
  version === "latest"
)
  throw Error(
    "Usage: node deploy/release.mjs " + profiles.join("|") + " build|preflight|up|check|readiness|invite|renew-tls|rotate-auth|backup|restore|check-restore|stop-restore|rollback|stop VERSION [point]",
  );
const live = name === "live", launch = name === "launch", clean = live || launch,
  recovery = ["restore", "stop-restore", "check-restore"].includes(action);
const dir = resolve(root, ".state", name),
  envFile = resolve(dir, "release.env");
const settings = parseEnv(readFileSync(envFile, "utf8"));
if (launch) checkLaunchSettings(settings);
const review = name === "review";
const showcase = name === "showcase";
if (review || showcase) {
  if (review) checkReviewSettings(settings);
  else checkShowcaseSettings(settings);
  if (existsSync(resolve(dir, "settings/demo-login")))
    throw Error("Local password overrides are forbidden on a networked demo.");
}
if (
  settings.MODE !== (clean ? "production" : "staging") ||
  settings.DATABASE !== (clean ? "hnu_live" : "hnu_pilot") ||
  realpathSync(resolve(root, settings.DIR)) !== realpathSync(dir) ||
  !settings.ORIGIN.startsWith("https://") ||
  (!live &&
    (settings.BIND_HOST !== "127.0.0.1" || (!review && !launch && !showcase && settings.ORIGIN !== "https://localhost:" + localPort(name)) ||
      (!review && Number(settings.TLS_PORT) !== localPort(name))))
)
  throw Error("Environment boundary mismatch.");
if (live && (!settings.ALERT_TO || settings.ALERT_TO.endsWith(".test"))) throw Error("Set a live alert mailbox.");
const localVault = !live || settings.VAULT_MODE === "local";
if (localVault) {
  checkLocalVault(root, dir, settings.VAULT, live);
  if (live && process.platform !== "linux") throw Error("Live deployment requires Linux.");
} else {
  if (settings.VAULT_MODE && settings.VAULT_MODE !== "mount") throw Error("Unknown storage mode.");
  if (process.platform !== "linux" || !settings.VAULT.startsWith("/") || settings.VAULT === "/")
    throw Error("Live backups require an external Linux mount");
  const fs = execFileSync("findmnt", ["-n", "-M", settings.VAULT, "-o", "FSTYPE"], {
    encoding: "utf8",
  }).trim();
  if (!["nfs", "nfs4", "cifs", "ceph", "fuse.sshfs"].includes(fs))
    throw Error("External backup share required");
  if (!existsSync(resolve(settings.VAULT, ".hnu-live-vault"))) throw Error("Wrong backup share");
}
const project = "hnu-" + name + (recovery ? "-restore" : "");
const env = {
  ...process.env,
  ...settings,
  RELEASE: version,
  PILOT_CREDENTIALS: name === "team" || review || showcase ? "individual" : "shared",
  ARCHIVE_MODE: recovery ? "off" : "on",
  RECOVERY: String(recovery),
  GRADING_OFFLINE: String(recovery || (name !== "demo" && !live) ||
    (live ? settings.GRADING_OFFLINE !== "false" : settings.GRADING_OFFLINE === "true")),
};
const recoveryNet = { security: 90, ci: 88, demo: 87, rehearsal: 89, live: 86, validation: 91, team: 92, drill: 93, review: 94, acceptance: 95, launch: 96, showcase: 97 }[name];
env.ISOLATED_GRADER_NET = "172.29." + (recoveryNet + (recovery ? 50 : 40)) + ".0/24";
const isolatedLocal = name === "team" || name === "drill" || review || launch || name === "acceptance" || showcase;
if (isolatedLocal) env.LOCAL_NET = "172.29." + (recoveryNet + (recovery ? 80 : 70));
if (recovery)
  Object.assign(env, {
    EDGE_IP: "172.29." + recoveryNet + ".10",
    EDGE_NET: "172.29." + recoveryNet + ".0/24",
    BIND_HOST: "127.0.0.1",
    TLS_PORT: "8459",
    ORIGIN: "https://localhost:8459",
    SMTP_HOST: "disabled.invalid",
    SMTP_USER: "",
  });
const common = [
  "compose",
  "-p",
  project,
  "--env-file",
  envFile,
  "-f",
  "compose.yaml",
  ...(live ? [] : ["-f", launch ? "launch.yaml" : "staging.yaml"]),
  ...(isolatedLocal ? ["-f", "local-networks.yaml"] : []),
  ...(env.GRADING_OFFLINE === "true" ? ["-f", "offline.yaml"] : []),
];
const docker = (args, capture = false) =>
  execFileSync("docker", args, {
    cwd: root,
    env,
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
  });
const dc = (...args) => docker([...common, ...args]);
const job = (...args) => dc("run", "--rm", "--no-deps", ...args);
function prepareLocalBackup() {
  if (!localVault || process.platform !== "linux") return;
  // Only the validated local vault is mounted. Never change a recovery or external mount.
  docker(["run", "--rm", "--pull", "never", "--network", "none", "--read-only",
    "--mount", "type=bind,source=" + resolve(root, settings.VAULT) + ",target=/vault",
    "--entrypoint", "sh", "hnu-db:" + version, "-ec", prepareVaultAccess]);
}
const legacy = action === "rollback" && !JSON.parse(readFileSync(resolve(dir,version+".json"),"utf8")).images.grader;
const services = ["db", "api", "web", "migrations", ...(legacy ? [] : ["grader"]), ...(clean ? [] : ["pilot"])];
const up = (...names) =>
  dc("up", "--no-build", "--no-deps", "-d", "--wait", "--wait-timeout", "180", ...names);
const inspect = () =>
  Object.fromEntries(
    services.map((s) => [
      s,
      docker(["image", "inspect", "hnu-" + s + ":" + version, "--format", "{{.Id}}"], true).trim(),
    ]),
  );
const fetchPage = (path) =>
  new Promise((ok, fail) => {
    const req = request(
      (review || launch || showcase ? "https://127.0.0.1:" + env.TLS_PORT : env.ORIGIN) + path,
      { ca: live ? undefined : readFileSync(resolve(dir, "settings/web.crt")), timeout: 8000 },
      (res) => {
        res.resume();
        res.once("end", () => ok(res.statusCode));
      },
    );
    req.on("timeout", () => req.destroy(Error("HTTPS timeout")));
    req.on("error", fail);
    req.end();
  });
async function check() {
  dc(
    "exec",
    "-T",
    "api",
    "node",
    "-e",
    "Promise.all(['/live','/ready'].map(async path=>{if(!(await fetch('http://127.0.0.1:4000'+path)).ok)process.exit(1)}))",
  );
  if (!live || !recovery) {
    for (const [path, status] of [
      ["/login", 200],
      ["/registration", 200],
      ["/api/v1/auth/me", 401],
      ["/api/missing", 404],
      ["/storage/materials", 404],
    ]) {
      if ((await fetchPage(path)) !== status) throw Error("Unexpected HTTPS response on " + path);
    }
  }
  console.log(project + " health checks passed.");
}
const history = resolve(dir, version + ".json");
function scannerImage() {
  const ref = readFileSync(resolve(root,"compose.yaml"),"utf8").match(/image: (clamav\/clamav:[\w.-]+@sha256:[a-f0-9]{64})\s/);
  if (!ref) throw Error("Missing pinned scanner image.");
  return docker(["image","inspect",ref[1],"--format","{{.Id}}"],true).trim();
}
function pg(sql) {
  return docker(
    [...common, "exec", "-T", "db", "psql", "-XAtq", "-U", "postgres", "-d", env.DATABASE, "-c", sql],
    true,
  ).trim();
}
function schema() {
  return pg(
    "SELECT string_agg(migration_name||':'||checksum,',' ORDER BY migration_name) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
  );
}
function remember() {
  const record = { images: inspect(), schema: schema() };
  writeFileSync(history, JSON.stringify(record, null, 2));
  writeFileSync(resolve(dir, "current"), version);
}
if (live && ["up","preflight","invite","readiness"].includes(action)) {
  checkLiveDirectory(dir, settings);
  const manifest = JSON.parse(readFileSync(resolve(root, "releases", version + ".json"), "utf8"));
  checkPromotion(manifest, version, inspect());
}
async function operationalCheck(requireAdmin) {
  await check();
  const active = readFileSync(resolve(dir, "current"), "utf8").trim();
  const record = JSON.parse(readFileSync(history, "utf8"));
  const images = inspect();
  if (version !== active || !record.schema || schema() !== record.schema ||
      Object.entries(images).some(([service,id]) => record.images[service] !== id))
    throw Error("The active release, images or database migration history changed.");
  for (const service of ["api","db","web","grader","monitor","scanner","backup"]) {
    const id = docker([...common, "ps", "-q",service], true).trim();
    if (!id) throw Error("Service unavailable: " + service);
    const data = JSON.parse(docker(["inspect",id],true))[0];
    const expected = service === "scanner" ? scannerImage() : images[{monitor:"api",backup:"db"}[service] || service];
    if (!data.State.Running || (data.State.Health && data.State.Health.Status !== "healthy") ||
      (expected && data.Image !== expected)) throw Error("Service health or image mismatch: " + service);
    if (service !== "web" && Object.keys(data.HostConfig.PortBindings || {}).length)
      throw Error("Unexpected external port on " + service);
    if (service === "web") {
      const ports = data.HostConfig.PortBindings || {};
      const bindings = ports["8443/tcp"];
      if (Object.keys(ports).length !== 1 || bindings?.length !== 1 ||
        bindings[0].HostIp !== settings.BIND_HOST || bindings[0].HostPort !== settings.TLS_PORT)
        throw Error("Unexpected portal binding.");
    }
  }
  dc("exec","-T","monitor","node","-e",
    "const t=Number(require('fs').readFileSync('/tmp/watch-heartbeat','utf8'));if(!t||Math.abs(Date.now()-t)>90000)process.exit(1)");
  const info = JSON.parse(docker([...common,"exec","-T","api","node","-e",
    "fetch('http://127.0.0.1:4000/internal/health',{signal:AbortSignal.timeout(15000)}).then(r=>r.json()).then(d=>console.log(JSON.stringify(d)))"],true));
  const deployment = info.deployment;
  if (info.faults.length || !info.backupAt || info.scanner !== true || !deployment?.smtp ||
    deployment.version !== version || deployment.gradingOffline !== (env.GRADING_OFFLINE === "true") ||
    deployment.environment !== (live ? "Production" : launch ? "Local rehearsal" : "Staging"))
    throw Error("Operational checks failed: " + (info.faults.join(", ") || "service configuration"));
  if (clean && pg("SELECT EXISTS(SELECT 1 FROM users WHERE lower(email) LIKE '%.test') OR EXISTS(SELECT 1 FROM audit_events WHERE action='ise_pilot_v1')") !== "f")
    throw Error("Pilot data is forbidden.");
  if (requireAdmin && pg("SELECT EXISTS(SELECT 1 FROM users WHERE role='super_admin' AND state='active' AND verified_at IS NOT NULL AND mfa_secret IS NOT NULL)") !== "t")
    throw Error("Complete activation and MFA for the first Super Admin.");
  console.log(JSON.stringify({profile:name,version,...deployment,backupAt:info.backupAt,
    scanner:info.scanner,monitor:"healthy",adminMfaChecked:requireAdmin}));
}
switch (action) {
  case "renew-tls": {
    if (!live || readFileSync(resolve(dir,"current"),"utf8").trim() !== version)
      throw Error("Choose the active live release.");
    checkPromotion(JSON.parse(readFileSync(resolve(root,"releases",version+".json"),"utf8")),version,inspect());
    await renewWebCertificate(dir, new URL(settings.ORIGIN).hostname, process.env.HNU_CERT, process.env.HNU_KEY, async () => {
      dc("up","--no-build","--force-recreate","--no-deps","-d","--wait","--wait-timeout","180","api","web");
      await check();
    });
    job("backup","once");
    console.log("Replaced the web certificate and verified HTTPS.");
    break;
  }
  case "preflight":
    if (!live) throw Error("Preflight requires the live profile.");
    scannerImage();
    docker([...common, "config", "--quiet"]);
    console.log("Production settings, certificates and release images verified.");
    break;
  case "readiness":
    await operationalCheck(true);
    break;
  case "invite": {
    if (readFileSync(resolve(dir, "current"), "utf8").trim() !== version || !arg || process.argv.length !== 8)
      throw Error("Supply deployed version, email and names in English and Arabic.");
    if (clean) await operationalCheck(false);
    dc("exec", "-T", "api", "node", "entry.mjs", "invite", ...process.argv.slice(5));
    break;
  }
  case "rotate-auth": {
    if (readFileSync(resolve(dir, "current"), "utf8").trim() !== version)
      throw Error("Choose the active release.");
    job("backup", "once");
    dc("stop", "api");
    const secret = resolve(dir, "settings/auth");
    writeFileSync(secret, randomBytes(36).toString("hex"), { mode: 0o644 });
    chmodSync(secret, 0o644);
    pg(
      "BEGIN; UPDATE auth_sessions SET revoked_at=now() WHERE revoked_at IS NULL; UPDATE users SET token_digest=NULL,token_purpose=NULL,token_expires_at=NULL,mfa_pending=NULL,mfa_challenge=NULL,mfa_until=NULL WHERE token_digest IS NOT NULL OR mfa_challenge IS NOT NULL; INSERT INTO audit_events(action,entity_type,entity_id) VALUES ('auth_key_rotated','system',gen_random_uuid()); COMMIT",
    );
    up("api");
    await check();
    job("backup", "once");
    break;
  }
  case "upgrade-fixture": {
    if (!["ci", "rehearsal", "drill"].includes(name)) throw Error("Upgrade tests require an isolated target.");
    up("db");
    if (pg("SELECT to_regclass('public.terms') IS NULL") !== "t") throw Error("Fresh database required");
    job("previous");
    pg(
      "INSERT INTO terms(start_year,season,starts_on,ends_on) VALUES(2023,'spring','2024-02-01','2024-06-01')",
    );
    break;
  }
  case "check-upgrade": {
    if (
      !["ci", "rehearsal", "drill"].includes(name) ||
      pg("SELECT count(*) FROM terms WHERE start_year=2023 AND archived=false") !== "1"
    )
      throw Error("Pre-upgrade row missing.");
    console.log("Pre-upgrade calendar row preserved.");
    break;
  }
  case "build":
    if (clean) throw Error("Promote the images tested on staging. Do not build in production.");
    if (existsSync(history)) throw Error("Choose a new immutable release tag.");
    dc("build", ...services, "previous");
    break;
  case "up": {
    inspect();
    const last = resolve(dir, "current");
    if (existsSync(history) &&
        JSON.stringify(JSON.parse(readFileSync(history, "utf8")).images) !== JSON.stringify(inspect()))
      throw Error("Release tag changed. Use a new version.");
    prepareLocalBackup();
    if (existsSync(last)) {
      const existing = readFileSync(last, "utf8").trim();
      if (existing !== version && docker([...common, "ps", "-q", "db"], true).trim()) {
        job("backup", "once");
      }
    }
    const factorPath = resolve(dir, "settings/mfa");
    if (!existsSync(factorPath)) {
      const lastVersion = readFileSync(last, "utf8").trim();
      const previous = JSON.parse(readFileSync(resolve(dir, lastVersion + ".json"), "utf8"));
      if (
        !previous.schema.includes("20261226150000_academic_management") ||
        previous.schema.includes("security_files")
      )
        throw Error("Missing MFA key. Restore the original key from encrypted backup.");
      writeFileSync(factorPath, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o644 });
      chmodSync(factorPath, 0o644);
    }
    const wrappingKey = resolve(dir,"settings/grading");
    const gradingDir = resolve(dir,"grading");
    if (!existsSync(wrappingKey)) {
      if (existsSync(resolve(gradingDir,"gemini.enc"))) throw Error("Restore the grading secret before upgrading.");
      writeFileSync(wrappingKey, randomBytes(32).toString("hex"), {flag:"wx",mode:0o644});
    }
    mkdirSync(gradingDir,{recursive:true,mode:0o700});
    if (process.platform === "linux" && process.getuid() === 0) chownSync(gradingDir,1000,1000);
    up("db", ...(live ? [] : ["mail"]));
    job("migrations");
    if (!clean) job("pilot");
    up("grader");
    up("scanner");
    up("api");
    up("web");
    await check();
    up("backup");
    up("monitor");
    remember();
    break;
  }
  case "check-restore":
  case "check":
    await check();
    break;
  case "backup":
    prepareLocalBackup();
    job("backup", "once");
    break;
  case "rollback": {
    const prior = JSON.parse(readFileSync(history, "utf8"));
    if (
      !prior.schema ||
      schema() !== prior.schema ||
      JSON.stringify(inspect()) !== JSON.stringify(prior.images)
    )
      throw Error("Migration history or image identity differs. Refusing automatic rollback.");
    if (live) {
      checkLiveDirectory(dir,settings);
      checkPromotion(JSON.parse(readFileSync(resolve(root,"releases",version+".json"),"utf8")),version,inspect());
      const runningDb = docker([...common,"ps","-q","db"],true).trim();
      if (!runningDb || docker(["inspect",runningDb,"--format","{{.Image}}"],true).trim() !== prior.images.db)
        throw Error("Database image changed. Use the isolated recovery procedure.");
      job("backup","once");
    }
    up("scanner");
    if (legacy) dc("stop","grader");
    else up("grader");
    up("api");
    up("web");
    up("monitor");
    await check();
    writeFileSync(resolve(dir, "current"), version);
    break;
  }
  case "restore": {
    if (!/^hnu_\d{8}_\d{6}_\d+$/.test(arg ?? "")) throw Error("Specify a recovery point from vault/points.");
    if (live && docker(["ps", "--filter", "label=com.docker.compose.project=hnu-live", "-q"], true).trim())
      throw Error("Use an isolated recovery host without a live deployment.");
    job("restore", arg);
    up("db");
    for (let n = 0; pg("SELECT pg_is_in_recovery()") !== "f"; n++) {
      if (n >= 60) throw Error("Recovery has not finished.");
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (!clean && pg("SELECT count(*) FROM audit_events WHERE action='ise_pilot_v1'") !== "1")
      throw Error("Unknown restored database.");
    pg("UPDATE auth_sessions SET revoked_at=now() WHERE revoked_at IS NULL");
    up("scanner");
    up("api");
    up("web");
    await check();
    break;
  }
  case "stop-restore":
  case "stop":
    dc("--profile", "jobs", "stop");
    break;
  default:
    throw Error("Invalid release task");
}
