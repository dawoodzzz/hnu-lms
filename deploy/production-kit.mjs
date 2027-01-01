// Export only runtime inputs from the release proven by both local rehearsals.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, createWriteStream, copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { once } from "node:events";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { checkPromotion } from "./live-check.mjs";

const root = fileURLToPath(new URL("../",import.meta.url));
const version = process.argv[2];
assert.match(version || "",/^[a-z0-9][a-z0-9_.-]{0,63}$/);
assert.notEqual(version,"latest");
const state = (name, path) => readFileSync(resolve(root,"deploy/.state",name,path),"utf8").trim();
const launch = JSON.parse(state("launch","launch-check.json"));
const recovery = JSON.parse(state("acceptance","recovery-check.json"));
assert.equal(recovery.point,JSON.parse(state("acceptance","check.json")).point);
const tags = [];
const images = {};
for (const service of ["api","db","grader","migrations","web"]) {
  const tag = "hnu-" + service + ":" + version;
  const [info] = JSON.parse(execFileSync("docker",["image","inspect",tag],{encoding:"utf8"}));
  assert.equal(info.Os + "/" + info.Architecture,"linux/amd64");
  images[service] = info.Id;
  tags.push(tag);
}
for (const [profile, proof] of [["launch",launch],["acceptance",recovery]]) {
  assert.equal(state(profile,"current"),version);
  assert.equal(proof.version,version);
  for (const [name,id] of Object.entries(images)) assert.equal(proof.images[name],id);
}
const manifest = {version, images, platform:"linux/amd64", bootstrapTest:launch.checkedAt,
  recoveryTest:recovery.checkedAt};
checkPromotion(manifest,version,images);
const out = resolve(root,"artifacts","HNU-"+version+"-linux-amd64");
assert.ok(!existsSync(out),"Release folder already exists. Preserve it and choose a new version.");
mkdirSync(resolve(out,"deploy/releases"),{recursive:true});
const entries = ["deploy/compose.yaml","deploy/offline.yaml","deploy/init.mjs","deploy/profiles.mjs",
  "deploy/live-check.mjs","deploy/vault.mjs","deploy/release.mjs","deploy/renew-tls.mjs"];
for (const path of entries) copyFileSync(resolve(root,path),resolve(out,path));
copyFileSync(resolve(root,"docs/HNU-Phase10-Launch.md"),resolve(out,"README.md"));
const record = "deploy/releases/"+version+".json";
writeFileSync(resolve(out,record),JSON.stringify(manifest,null,2)+"\n");
const archive = "images.tar.gz";
const save = spawn("docker",["image","save",...tags],{stdio:["ignore","pipe","inherit"]});
const exited = once(save,"close");
await pipeline(save.stdout,createGzip({level:2}),createWriteStream(resolve(out,archive),{flags:"wx"}));
assert.equal((await exited)[0],0,"Docker export failed. Do not distribute an incomplete folder.");
const sums = [];
for (const path of [...entries,"README.md",record,archive].sort()) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(resolve(out,path))) hash.update(chunk);
  sums.push(hash.digest("hex")+"  "+path);
}
writeFileSync(resolve(out,"SHA256SUMS"),sums.join("\n")+"\n",{flag:"wx"});
console.log("Exported five verified runtime images and deployment files to",out);
