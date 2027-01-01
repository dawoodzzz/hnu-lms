import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkProductionSettings,
  checkProductionData,
} from "../dist/production.js";

const settings = {
  WEB_ORIGIN: "https://portal.university.edu.eg",
  DATABASE_URL: "postgresql://db/hnu_live",
  SMTP_HOST: "smtp.university.edu.eg",
  SMTP_FROM: "accounts@university.edu.eg",
  MFA_KEY: "separate-factor",
  AUTH_SECRET: "session-secret",
  RECOVERY: false,
  GRADING_OFFLINE: true,
};
const domains = new Set(["university.edu.eg"]);
test("Live settings isolate the pilot, mail and secrets without breaking isolated recovery", () => {
  checkProductionSettings(settings, domains);
  for (const option of [
    { WEB_ORIGIN: "https://localhost:8443" },
    { WEB_ORIGIN: "https://portal.hnu.test" },
    { DATABASE_URL: "postgresql://db/hnu_pilot" },
    { SMTP_HOST: "127.0.0.1" },
    { SMTP_FROM: "accounts@other.test" },
    { AUTH_SECRET: settings.MFA_KEY },
    { RECOVERY: true },
  ])
    assert.throws(() =>
      checkProductionSettings({ ...settings, ...option }, domains),
    );
  for (const domain of [
    "hnu.test",
    "demo.invalid",
    "example.org",
    "localhost",
    "*.edu.eg",
  ])
    assert.throws(() => checkProductionSettings(settings, new Set([domain])));
  const restore = {
    ...settings,
    WEB_ORIGIN: "https://localhost:8459",
    SMTP_HOST: "disabled.invalid",
    RECOVERY: true,
  };
  checkProductionSettings(restore, domains);
  assert.throws(() =>
    checkProductionSettings({ ...restore, GRADING_OFFLINE: false }, domains),
  );
});
test("The live startup guard reads only identifiers and refuses pilot markers and test accounts", async () => {
  function model(found) {
    return {
      findFirst: async ({ select }) => {
        assert.deepEqual(select, { id: true });
        return found ? { id: "fake" } : null;
      },
    };
  }
  await checkProductionData({ auditEvent: model(false), user: model(false) });
  for (const [marker, account] of [
    [true, false],
    [false, true],
  ]) {
    await assert.rejects(
      checkProductionData({ auditEvent: model(marker), user: model(account) }),
      /Demo data detected/,
    );
  }
});
