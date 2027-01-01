import { readFileSync, writeFileSync } from "node:fs";
import nodemailer from "nodemailer";
const env = process.env;
const port = Number(env.SMTP_PORT);
const mail = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port,
  secure: port === 465,
  requireTLS: env.NODE_ENV === "production" && port !== 465,
  auth: env.SMTP_USER
    ? { user: env.SMTP_USER, pass: readFileSync("/run/secrets/smtp", "utf8").trim() }
    : undefined,
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 10000,
});
let previous = "",
  pending = new Set(),
  lastSent = 0;
async function check() {
  const faults = new Set();
  try {
    const result = await fetch("http://api:4000/internal/health", { signal: AbortSignal.timeout(8000) });
    if (!result.ok) throw Error();
    const state = await result.json();
    for (const item of state.faults) faults.add(item);
  } catch {
    faults.add("api");
  }
  try {
    await mail.verify();
  } catch {
    faults.add("mail");
  }
  const state = [...faults].sort().join(", ");
  if (state === previous && !pending.size && (!state || Date.now() - lastSent < 1800000)) return;
  for (const item of faults) pending.add(item);
  try {
    const message = state ? "Check " + state : "Service recovered";
    await mail.sendMail({
      from: env.SMTP_FROM,
      to: env.ALERT_TO,
      subject: "HNU operations — " + message,
      text:
        "Release " +
        env.RELEASE_ID +
        "\n" +
        message +
        "\nObserved issues: " +
        ([...pending].join(", ") || previous) +
        "\n" +
        new Date().toISOString(),
    });
    previous = state;
    pending.clear();
    lastSent = Date.now();
    console.log("Operations notification delivered", state || "recovered");
  } catch {
    pending.add("mail");
    console.error("Operations notification pending", state);
  }
}
for (;;) {
  await check();
  writeFileSync("/tmp/watch-heartbeat", String(Date.now()));
  await new Promise((done) => setTimeout(done, 20000));
}
