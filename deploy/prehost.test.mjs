import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { checkReviewSettings, checkShowcaseSettings, localPort, profiles, reviewOrigin } from "./profiles.mjs";
import { checkLocalVault, liveStorageMode } from "./vault.mjs";

test("local ports stay distinct and do not change existing demo ports", () => {
  const ports = profiles.filter(name => name !== "live").map(localPort);
  assert.equal(localPort("demo"), 8443);
  assert.equal(localPort("team"), 8449);
  assert.equal(localPort("drill"), 8450);
  assert.equal(localPort("review"), 8451);
  assert.equal(localPort("showcase"), 18454);
  assert.equal(new Set(ports).size, ports.length);
  assert.ok(!ports.includes(8459));
  assert.throws(() => localPort("live"));
  assert.throws(() => localPort("../demo"));
});

test("temporary site isolates the pilot and accepts only a single Cloudflare HTTPS host", () => {
  const safe = {
    ORIGIN: "https://temporary-hnu-demo.trycloudflare.com",
    MODE: "staging", DATABASE: "hnu_pilot", DIR: "./.state/showcase",
    VAULT_MODE: "local", VAULT: "./.state/showcase/vault", BIND_HOST: "127.0.0.1",
    TLS_PORT: "18454", MAIL_PORT: "18037", EDGE_IP: "172.29.81.10", EDGE_NET: "172.29.81.0/24",
    DOMAINS: "hnu.test", SMTP_HOST: "mail", SMTP_PORT: "1025", SMTP_USER: "", GRADING_OFFLINE: "true",
  };
  checkShowcaseSettings(safe);
  for (const ORIGIN of ["http://example.trycloudflare.com", "https://example.trycloudflare.com/login",
    "https://example.trycloudflare.com.invalid", "https://a.b.trycloudflare.com", "https://localhost:18454",
    "https://example.trycloudflare.com:8080", "https://user@example.trycloudflare.com", "https://*.trycloudflare.com"])
    assert.throws(() => checkShowcaseSettings({ ...safe, ORIGIN }));
  for (const change of [{ DATABASE:"hnu_live" }, { DIR:"./.state/review" }, { VAULT:"./.state/demo/vault" },
    { BIND_HOST:"0.0.0.0" }, { GRADING_OFFLINE:"false" }, { TLS_PORT:"8443" }, { SMTP_HOST:"external.invalid" }])
    assert.throws(() => checkShowcaseSettings({ ...safe, ...change }));
});

test("private review accepts exactly the private HTTPS origin and loopback services", () => {
  for (const host of [undefined, "localhost", "example.org", "a.ts.net", ".b.ts.net", "-a.b.ts.net",
    "a.b.ts.net:443", "a.b.ts.net/path", "a.b.ts.net.evil.org", "user@a.b.ts.net", "a.b.ts.net\n"])
    assert.throws(() => reviewOrigin(host));
  const safe = {
    ORIGIN: reviewOrigin("hnu-review.private-zone.ts.net"), DIR: "./.state/review", BIND_HOST: "127.0.0.1",
    TLS_PORT: "8451", GRADING_OFFLINE: "true", SMTP_HOST: "mail", SMTP_PORT: "1025",
    DOMAINS: "hnu.test", SMTP_USER: "", VAULT_MODE: "local"
  };
  checkReviewSettings(safe);
  const alternate = { ...safe, TLS_PORT: "18451" };
  checkReviewSettings(alternate);
  assert.throws(() => checkReviewSettings({ ...alternate, BIND_HOST: "0.0.0.0" }));
  assert.throws(() => checkReviewSettings({ ...alternate, TLS_PORT: "18452" }));
  for (const change of [
    { ORIGIN: "http://a.b.ts.net" }, { ORIGIN: "https://a.b.ts.net/path" }, { DIR: "./.state/team" },
    { BIND_HOST: "0.0.0.0" }, { TLS_PORT: "8449" }, { GRADING_OFFLINE: "false" },
    { SMTP_HOST: "external.example.org" }, { DOMAINS: "example.org" }, { VAULT_MODE: "mount" }
  ]) assert.throws(() => checkReviewSettings({ ...safe, ...change }));
});

test("live storage requires one explicit choice with no fallback", () => {
  assert.equal(liveStorageMode({ HNU_LOCAL_VAULT: "1" }), "local");
  assert.equal(liveStorageMode({ HNU_VAULT: "/mnt/vault" }), "mount");
  assert.throws(() => liveStorageMode({}));
  assert.throws(() => liveStorageMode({ HNU_LOCAL_VAULT: "yes" }));
  assert.throws(() => liveStorageMode({ HNU_LOCAL_VAULT: "1", HNU_VAULT: "/mnt/vault" }));
});

test("local backups stay in their own directory and require the live marker", t => {
  const root = mkdtempSync(resolve(tmpdir(), "hnu-storage-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const team = resolve(root, "team"), live = resolve(root, "live");
  for (const dir of [team, live]) mkdirSync(resolve(dir, "vault"), { recursive: true });
  checkLocalVault(root, team, "team/vault");
  assert.throws(() => checkLocalVault(root, team, "live/vault"));
  assert.throws(() => checkLocalVault(root, live, "live/vault", true));
  writeFileSync(resolve(live, "vault/.hnu-local-vault"), "HNU live local storage\n");
  checkLocalVault(root, live, "live/vault", true);
  const other = resolve(root, "other");
  mkdirSync(other);
  symlinkSync(resolve(live, "vault"), resolve(other, "vault"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => checkLocalVault(root, other, "other/vault"));
});
