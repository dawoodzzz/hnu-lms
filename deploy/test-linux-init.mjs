// Exercise the live initializer on disposable Linux memory, without Docker socket or networking.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { prepareVaultAccess } from "./vault.mjs";

const version = process.argv[2];
assert.match(version || "", /^[a-z0-9][a-z0-9_.-]{0,63}$/);
execFileSync("docker", ["run", "--rm", "--network", "none", "--read-only",
  "--tmpfs", "/vault:rw,noexec,nosuid,nodev", "--entrypoint", "sh", "hnu-db:" + version, "-ec", `
  mkdir /vault/postgres
  chown postgres:postgres /vault/postgres
  chown 1001:1001 /vault
  chmod 0700 /vault
  gosu postgres test ! -x /vault
  ${prepareVaultAccess}
  ${prepareVaultAccess}
  gosu postgres test ! -r /vault
  gosu postgres test ! -w /vault
  gosu postgres touch /vault/postgres/probe
  gosu nobody test ! -x /vault
  test "$(stat -c %u /vault)" = 1001
`], {stdio:"inherit"});
console.log("PostgreSQL can access its backup repository without listing or writing the vault root.");
const sources = ["profiles.mjs","init.mjs","live-check.mjs","renew-tls.mjs","vault.mjs"];
const mounts = sources.flatMap(file => ["--mount",
  "type=bind,readonly,source=" + fileURLToPath(new URL(file,import.meta.url)) + ",target=/src/" + file]);
const input = `
import assert from "node:assert/strict";
import { copyFileSync, writeFileSync, readFileSync, chmodSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parseEnv } from "node:util";
for (const file of ${JSON.stringify(sources)}) copyFileSync("/src/"+file, file);
const { checkLiveDirectory, checkCertificate } = await import("./live-check.mjs");
const { renewWebCertificate } = await import("./renew-tls.mjs");
const ssl = (...args) => execFileSync("openssl", args, {stdio:"ignore"});
const domain = "portal.university.edu.eg";
ssl("req","-x509","-newkey","rsa:2048","-nodes","-keyout","root.key","-out","root.crt",
  "-days","120","-subj","/CN=Disposable root","-addext","basicConstraints=critical,CA:TRUE");
writeFileSync("ext","subjectAltName=DNS:"+domain+"\\nextendedKeyUsage=serverAuth\\nbasicConstraints=CA:FALSE\\n");
for (const name of ["first","next","short"]) {
  ssl("req","-newkey","rsa:2048","-nodes","-keyout",name+".key","-out",name+".csr","-subj","/CN="+domain);
  ssl("x509","-req","-in",name+".csr","-CA","root.crt","-CAkey","root.key","-CAcreateserial",
      "-days",name === "short" ? "7" : "90","-extfile","ext","-out",name+".crt");
}
assert.throws(()=>checkCertificate("first.crt","first.key",domain), /untrusted/);
Object.assign(process.env, {
  SSL_CERT_FILE:"/trial/root.crt", HNU_LOCAL_VAULT:"1", HNU_DOMAIN:domain, HNU_DOMAINS:"university.edu.eg",
  HNU_SMTP_HOST:"mail.university.edu.eg", HNU_FROM:"portal@university.edu.eg",
  HNU_ALERT_TO:"ops@university.edu.eg", HNU_CERT:"first.crt", HNU_KEY:"first.key",
});
assert.throws(()=>checkCertificate("first.crt","next.key",domain), /match/);
assert.throws(()=>checkCertificate("first.crt","first.key","wrong.university.edu.eg"), /match/);
assert.throws(()=>checkCertificate("short.crt","short.key",domain), /14 days/);
execFileSync(process.execPath,["init.mjs","live"]);
const dir = ".state/live";
const settings = parseEnv(readFileSync(dir+"/release.env","utf8"));
checkLiveDirectory(dir,settings);
assert.throws(()=>execFileSync(process.execPath,["init.mjs","live"],{stdio:"ignore"}));
assert.throws(()=>checkLiveDirectory(dir,{...settings,DATABASE:"hnu_pilot"}));
chmodSync(dir+"/settings",0o755);
assert.throws(()=>checkLiveDirectory(dir,settings),/private/);
chmodSync(dir+"/settings",0o700);
let reloads=0;
await assert.rejects(renewWebCertificate(dir,domain,"next.crt","next.key",async()=>{
  if (++reloads === 1) throw Error("simulated failure");
}), /simulated failure/);
assert.equal(reloads,2);
assert.ok(readFileSync(dir+"/settings/web.crt").equals(readFileSync("first.crt")));
checkLiveDirectory(dir,settings);
await renewWebCertificate(dir,domain,"next.crt","next.key",async()=>checkLiveDirectory(dir,settings));
assert.ok(readFileSync(dir+"/settings/web.crt").equals(readFileSync("next.crt")));
console.log("Linux init, isolation, TLS chain, key, expiry, renewal and rollback checks passed.");
`;
execFileSync("docker",["run","--rm","--network","none","--user","0","--read-only",
  "--tmpfs","/trial:rw,noexec,nosuid,nodev","-w","/trial",...mounts,
  "-i","--entrypoint","node","hnu-api:"+version,"--input-type=module"],
  {input,stdio:["pipe","inherit","inherit"]});
