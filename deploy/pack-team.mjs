// Bundle only inputs needed to rebuild a rehearsal. No runtime volumes or workstation data.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const { zipSync, unzipSync, strToU8 } = createRequire(new URL("../frontend/package.json", import.meta.url))("fflate");
const root = fileURLToPath(new URL("../", import.meta.url));
const review = process.argv[2] === "--review";
assert.ok(process.argv.length === 2 || (review && process.argv.length === 3), "Usage: node deploy/pack-team.mjs [--review]");
const version = readFileSync(resolve(root, "deploy/.state", review ? "review" : "team", "current"), "utf8").trim();
assert.match(version, /^[a-z0-9][a-z0-9_.-]{0,63}$/);
const entries = {};
function add(path) {
  const disk = resolve(root, path);
  assert.ok(lstatSync(disk).isFile(), "Expected regular file " + path);
  entries[path] = new Uint8Array(readFileSync(disk));
}
function walk(folder, pattern) {
  assert.ok(lstatSync(resolve(root, folder)).isDirectory());
  for (const entry of readdirSync(resolve(root, folder), { withFileTypes: true })) {
    const path = folder + "/" + entry.name;
    if (path === "backend/src/generated" || entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) walk(path, pattern);
    else if (entry.isFile() && pattern.test(entry.name)) add(path);
    else throw Error("Review unrecognized bundle input " + path);
  }
}
for (const app of ["frontend", "backend"]) {
  for (const file of ["package.json", "package-lock.json", "tsconfig.json"]) add(app + "/" + file);
  walk(app + "/src", /\.(tsx?|css)$/);
}
walk("frontend/public", /\.(jpg|svg|png|webp)$/);
walk("backend/prisma/migrations", /^(migration\.sql|migration_lock\.toml)$/);
walk("deploy/images", /(^Dockerfile$|\.Dockerfile$|\.(mjs|sh|conf)$)/);
for (const file of [
  ".dockerignore", ".gitignore", ".gitattributes",
  "frontend/index.html", "frontend/vite.config.ts", "backend/prisma.config.ts", "backend/prisma/schema.prisma",
  "docs/data/HNU-ISE-Pilot.demo.json", "docs/data/HNU-ISE-Prep-2026.pilot.json",
  "deploy/pilot/seed.mjs", "deploy/init.mjs", "deploy/release.mjs", "deploy/live-check.mjs", "deploy/renew-tls.mjs",
  "deploy/profiles.mjs", "deploy/vault.mjs", "deploy/qa-check.mjs", "deploy/prehost.test.mjs",
  ...(review ? ["docs/HNU-Private-Review.md"] :
     ["Team-Local.cmd", "docs/HNU-Local-Team.md", "deploy/team.mjs", "deploy/demo-access.mjs", "deploy/local-demo-login.mjs"]),
  "deploy/compose.yaml", "deploy/staging.yaml", "deploy/offline.yaml", "deploy/local-networks.yaml",
]) add(file);
if (review) {
  for (const [path, bytes] of Object.entries(entries)) {
    assert.doesNotMatch(path, /(^|\/)(\.state|\.env[^/]*|storage|node_modules|Accounts\.txt)(\/|$)|\.(pem|key|dump|log|enc)$/i);
    assert.doesNotMatch(Buffer.from(bytes).toString("utf8"),
      /-----BEGIN [\w ]*PRIVATE KEY-----|AQ\.[A-Za-z0-9_-]{35,}|AIza[A-Za-z0-9_-]{32,}|team\.[\w.]+@hnu\.test/i,
      "Review possible private data in " + path);
  }
}
const sha = data => createHash("sha256").update(data).digest("hex");
entries["README.txt"] = strToU8("HNU LMS " + version +
  (review ? "\nPrivate trial build inputs only. See docs/HNU-Private-Review.md before setup.\n" :
    "\nLocal Docker build inputs only. See docs/HNU-Local-Team.md before setup.\n"));
entries["SHA256SUMS"] = strToU8(Object.keys(entries).sort().map(k => sha(entries[k]) + "  " + k).join("\n") + "\n");
const archive = zipSync(entries, { level: 6 });
const check = unzipSync(archive);
assert.deepEqual(Object.keys(check).sort(), Object.keys(entries).sort());
for (const [name, bytes] of Object.entries(check)) assert.equal(sha(bytes), sha(entries[name]));
const out = resolve(root, "artifacts");
mkdirSync(out, {recursive:true});
const file = "HNU-" + version + (review ? "-review.zip" : "-local.zip");
writeFileSync(resolve(out, file), archive, { flag: "wx" });
writeFileSync(resolve(out, file + ".sha256"), sha(archive) + "  " + file + "\n", { flag: "wx" });
console.log("Verified " + Object.keys(check).length + " entries in " + file);
