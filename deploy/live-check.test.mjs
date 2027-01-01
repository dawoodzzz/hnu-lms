import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLaunchSettings } from "./profiles.mjs";
import { checkLiveInputs, checkPromotion } from "./live-check.mjs";

test("the local dry run cannot bind externally, send real email or enable grading", () => {
  const settings = {
    MODE: "production", DATABASE: "hnu_live", DIR: "./.state/launch",
    VAULT_MODE: "local", VAULT: "./.state/launch/vault", BIND_HOST: "127.0.0.1",
    TLS_PORT: "8453", MAIL_PORT: "18036", ORIGIN: "https://portal.hnu.internal:8453",
    SMTP_HOST: "mail.hnu.internal", SMTP_PORT: "1025", SMTP_USER: "",
    DOMAINS: "hnu.internal", SMTP_FROM: "no-reply@hnu.internal", ALERT_TO: "alerts@hnu.internal",
    GRADING_OFFLINE: "true", ATTENDANCE_CAMPUS: "off",
  };
  checkLaunchSettings(settings);
  for (const key of Object.keys(settings))
    assert.throws(() => checkLaunchSettings({ ...settings, [key]: "changed" }), /Unsafe/);
});

test("pilot addresses, incomplete mail configuration and local domains cannot go live", () => {
  const input = {
    HNU_DOMAIN:"portal.university.edu.eg", HNU_CERT:"chain.pem", HNU_KEY:"web.key",
    HNU_SMTP_HOST:"mail.university.edu.eg", HNU_DOMAINS:"university.edu.eg,eng.university.edu.eg",
    HNU_FROM:"portal@university.edu.eg", HNU_ALERT_TO:"ops@university.edu.eg",
  };
  checkLiveInputs(input);
  for (const key of Object.keys(input)) assert.throws(() => checkLiveInputs({...input,[key]:""}));
  for (const change of [
    {HNU_DOMAIN:"localhost"}, {HNU_DOMAIN:"review.tail.ts.net"}, {HNU_DOMAIN:"127.0.0.1"},
    {HNU_DOMAIN:"portal.hnu.internal"}, {HNU_DOMAINS:"university.edu.eg,hnu.test"},
    {HNU_SMTP_HOST:"mail.local"}, {HNU_SMTP_PORT:"65536"}, {HNU_SMTP_USER:"sender"},
    {HNU_ALERT_TO:"operator@university.edu.eg\nBcc:bad"}, {HNU_FROM:"me@example.com"},
  ]) assert.throws(() => checkLiveInputs({...input,...change}));
});

test("the release must contain the five rehearsed images under the original version", () => {
  const images = Object.fromEntries(["api","db","web","grader","migrations"].map((name,i) =>
    [name, "sha256:" + String(i).repeat(64)]));
  const manifest = {version:"checked1", images};
  checkPromotion(manifest, "checked1", images);
  assert.throws(() => checkPromotion(manifest, "other", images));
  assert.throws(() => checkPromotion(manifest, "checked1", {...images, db:images.api}));
  assert.throws(() => checkPromotion({...manifest,images:{...images,pilot:images.api}}, "checked1", images));
  assert.throws(() => checkPromotion(manifest, "checked1", {...images, web:undefined}));
});
