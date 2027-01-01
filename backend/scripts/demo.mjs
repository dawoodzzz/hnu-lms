import "dotenv/config";
import assert from "node:assert/strict";
import { localUrl } from "../prisma/local-db.mjs";

localUrl();
const port = Number(process.env.PORT ?? 4000);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
const password = process.env.HNU_DEMO_PASSWORD;
assert.ok(password, "Use the generated local .env and seeded test accounts.");
const base = "http://127.0.0.1:" + port + "/api/v1";
async function call(path, token, body, expected = 200) {
  const res = await fetch(base + path, {
    redirect: "error", signal: AbortSignal.timeout(10000),
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(res.status, expected, path + " returned " + res.status + ", expected " + expected);
  if (res.status === 200) return res.json();
}

const examples = [
  ["superadmin", "SUPER_ADMIN", "/admin/faculties"],
  ["admin.eng", "FACULTY_ADMIN", "/admin/faculties"],
  ["nour", "DOCTOR", "/advising/requests"],
  ["hana.ta", "TA", "/meetings"],
  ["2026-01-03-00001", "STUDENT", "/me/enrollments"],
];
const results = [];
for (const [handle, role, path] of examples) {
  const email = handle + "@hnu.test";
  const { accessToken } = await call("/auth/login", null, { email, password });
  try {
    const { user } = await call("/auth/me", accessToken);
    assert.equal(user.role, role);
    const { data } = await call(path, accessToken);
    const blocked = role.endsWith("ADMIN") ? "/me/enrollments" : "/admin/users";
    await call(blocked, accessToken, undefined, 403);
    results.push({ email, role, path, rows: data.length, blocked: blocked + " (403)" });
    if (role === "STUDENT") {
      const { data: [term] } = await call("/me/terms", accessToken);
      assert.ok(term, "The demo student needs a term record.");
      const terms = "?termId=" + term.id;
      const { data: classes } = await call("/offerings" + terms, accessToken);
      const { data: registrations } = await call("/me/enrollments" + terms, accessToken);
      const { data: schedule } = await call("/me/schedule" + terms, accessToken);
      assert.ok([...classes, ...registrations, ...schedule].every(r => r.termId === term.id));
      assert.ok(schedule.every(m => registrations.some(r => r.status === "ENROLLED" &&
        r.offeringId === m.offeringId && (m.sectionId === null || r.sectionId === m.sectionId))));
      console.log("Weekly schedule", term.season, term.startYear, "Africa/Cairo");
      console.table(schedule.map(m => ({
        weekday: m.weekday, start: m.startsAt, end: m.endsAt, course: m.course.code,
        kind: m.kind, room: m.room, section: m.section?.sectionCode ?? "All",
      })));
      const { data: view } = await call("/me/registration-preview?termId=" + term.id, accessToken);
      assert.equal(view.termId, term.id);
      console.log("Registration preview", term.season, term.startYear, view.window,
        "Credits", view.enrolledCredits, "/", view.creditLimit);
      console.table(view.offerings.map(o => ({
        course: o.course.code, offering: o.offeringCode, eligible: o.eligible,
        missing: o.missingPrerequisites.join(", "), reasons: o.reasons.map(r => r.code).join(", "),
      })));
    }
  } finally {
    await call("/auth/logout", accessToken, {}, 204);
  }
  await call("/auth/me", accessToken, undefined, 401);
}
console.table(results);
console.log("All five roles checked. All demo sessions signed out.");
