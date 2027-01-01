import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { config } from "../dist/config.js";

export function academicApiTests({ api, db, login }) {
  const base = "/api/v1";
  const student = "2026-01-03-00001";
  const get = (session, path) => api.get(base + path).set("Authorization", "Bearer " + session.accessToken);
  const read = async (session, path) => {
    const { body } = await get(session, path).expect(200).expect("Content-Type", /json/);
    assert.deepEqual(Object.keys(body), ["data"]);
    return body.data;
  };
  const latestTerm = async session => (await read(session, "/me/terms"))[0].id;

  test("term filter separates retakes, preserves full lists and runs before pagination", async () => {
    const s = await login("2025-01-03-00001");
    const terms = await read(s, "/me/terms");
    assert.equal(terms.length, 3);
    const [current, spring, fall] = terms;
    assert.deepEqual(terms.map(t => t.season), ["FALL", "SPRING", "FALL"]);
    for (const path of ["/me/enrollments", "/offerings"]) {
      const all = await read(s, path);
      const collected = [];
      for (const t of terms) {
        const url = path + "?termId=" + t.id;
        const rows = await read(s, url);
        assert.ok(rows.length > 0);
        assert.ok(rows.every(r => r.termId === t.id && (r.studentTerm ?? r.facultyTerm).term.id === t.id));
        assert.deepEqual(rows, all.filter(r => r.termId === t.id));
        assert.deepEqual(await read(s, url + "&limit=1&offset=0"), rows.slice(0, 1));
        assert.deepEqual(await read(s, url + "&limit=1&offset=1"), rows.slice(1, 2));
        collected.push(...rows);
      }
      assert.deepEqual(collected.map(r => r.id).sort(), all.map(r => r.id).sort());
      assert.deepEqual(await read(s, path + "?termId=" + randomUUID()), []);
      await get(s, path + "?termId=invalid").expect(400);
      await get(s, path + "?termId=" + current.id + "&termId=" + spring.id).expect(400);
    }
    const [fail] = await read(s, "/me/enrollments?termId=" + fall.id);
    const [pass] = await read(s, "/me/enrollments?termId=" + spring.id);
    assert.equal(fail.course.code, "CSE101");
    assert.equal(pass.course.code, fail.course.code);
    assert.notEqual(pass.id, fail.id);
    assert.deepEqual([fail.credits, fail.percentage, fail.band.points], [3, 52, 0]);
    assert.deepEqual([pass.credits, pass.percentage, pass.band.points], [3, 86, 3.3]);
    assert.deepEqual(await read(s, "/me/schedule?termId=" + fall.id), []);
    const where = { id: pass.id };
    try {
      await db.enrollment.update({ where, data: { publishedAt: new Date(Date.now() + 86400000) } });
      const [hidden] = await read(s, "/me/enrollments?termId=" + spring.id);
      assert.deepEqual([hidden.percentage, hidden.band, hidden.publishedAt], [null, null, null]);
    } finally {
      await db.enrollment.update({ where, data: { publishedAt: new Date(pass.publishedAt) } });
    }
  });

  test("term-scoped offerings retain faculty, instructor and TA permissions", async () => {
    const s = await login(student);
    const termId = await latestTerm(s);
    const url = "/offerings?termId=" + termId;
    const eng = await login("admin.eng"), cs = await login("admin.cs");
    const engineering = await read(eng, url), computing = await read(cs, url);
    assert.equal(engineering.length, 5);
    assert.equal(computing.length, 2);
    assert.ok(engineering.every(o => !computing.some(c => c.id === o.id)));
    const doctor = await login("nour"), ta = await login("hana.ta");
    const courses = await read(doctor, url);
    assert.deepEqual(courses.map(o => o.course.code + "-" + o.code).sort(), ["CSE101-A", "CSE102-A", "CSE102-B"]);
    const programming = courses.filter(o => o.course.code === "CSE102");
    const feeds = await Promise.all(programming.map(o => read(doctor, "/offerings/" + o.id + "/posts")));
    assert.notEqual(feeds[0].id, feeds[1].id);
    assert.deepEqual(feeds.map(f => f.posts[0].title).sort(), ["Classes and objects", "Constructor practice"]);
    const labs = await read(ta, url);
    assert.equal(labs.length, 1);
    assert.deepEqual(labs[0].sections.map(l => l.sectionCode), ["1"]);
    for (const user of [doctor, ta, eng]) {
      await get(user, "/me/schedule?termId=" + termId).expect(403);
      await get(user, "/me/enrollments?termId=" + termId).expect(403);
    }
    const faculty = (await read(eng, "/admin/faculties"))[0];
    assert.equal(typeof faculty.programs[0].graduationCredits, "number");
    assert.equal(typeof faculty.programs[0].electiveCredits, "number");
  });

  test("weekly schedule includes lectures plus the student's actual section in campus time", async () => {
    const a = await login(student), b = await login("2026-01-03-00002");
    const termId = await latestTerm(a);
    const url = "/me/schedule?termId=" + termId;
    const slots = await read(a, url);
    assert.deepEqual(slots.map(m => [m.weekday, m.startsAt, m.endsAt, m.course.code, m.kind, m.room]), [
      [1, "09:00:00", "11:00:00", "CSE101", "LECTURE", "ENG-102"],
      [2, "09:00:00", "11:00:00", "MATH101", "LECTURE", "ENG-201"],
      [3, "09:00:00", "11:00:00", "CSE101", "LAB", "LAB-01"],
    ]);
    assert.ok(slots.every(m => m.termId === termId && m.course.titleEn && m.offeringId && m.offeringCode));
    assert.equal(slots[0].section, null);
    assert.equal(slots[2].section.sectionCode, "1");
    assert.deepEqual(slots[2].section.assistantNames, ["Hana Kamal"]);
    const otherLab = (await read(b, url)).find(m => m.kind === "LAB");
    assert.equal(otherLab.room, "LAB-02");
    assert.notEqual(otherLab.sectionId, slots[2].sectionId);
    const ownEnrollment = (await read(a, "/me/enrollments?termId=" + termId))
      .find(e => e.offeringId === slots[2].offeringId);
    const where = { id: ownEnrollment.id };
    try {
      await db.enrollment.update({ where, data: { sectionId: otherLab.sectionId } });
      const moved = await read(a, url);
      assert.equal(moved.length, 3);
      assert.equal(moved[2].id, otherLab.id);
      assert.ok(!moved.some(m => m.room === "LAB-01"));
    } finally {
      await db.enrollment.update({ where, data: { sectionId: ownEnrollment.sectionId } });
    }
    const extra = await db.meeting.create({ data: {
      offeringId: slots[0].offeringId, kind: "TUTORIAL", room: "TEST-ROOM", weekday: 1,
      startsAt: new Date("1970-01-01T08:15:00Z"), endsAt: new Date("1970-01-01T08:45:00Z"),
    } });
    try {
      const sorted = await read(a, url);
      assert.equal(sorted[0].startsAt, "08:15:00");
      assert.equal(sorted[1].startsAt, "09:00:00");
    } finally {
      await db.meeting.delete({ where: { id: extra.id } });
    }
    await get(a, "/meetings").expect(403);
  });

  test("schedule ignores pending, waitlisted, dropped and withdrawn rows, including shared courses", async () => {
    for (const [handle, status] of [
      ["2026-02-01-00002", "WAITLISTED"], ["2026-01-03-00004", "PENDING_REVIEW"],
      ["2026-01-02-00001", "WITHDRAWN"], ["2026-01-02-00002", "DROPPED"],
    ]) {
      const s = await login(handle);
      const termId = await latestTerm(s);
      const rows = await read(s, "/me/enrollments?termId=" + termId);
      assert.ok(rows.some(e => e.status === status));
      const schedule = await read(s, "/me/schedule?termId=" + termId);
      const enrolled = rows.filter(e => e.status === "ENROLLED").map(e => e.offeringId);
      assert.deepEqual([...new Set(schedule.map(m => m.offeringId))].sort(), enrolled.sort());
      assert.ok(schedule.some(m => m.course.code === "MATH101"));
    }
  });

  test("schedule validates term and identity and returns stable errors with CORS headers", async () => {
    const s = await login(student);
    const termId = await latestTerm(s);
    const path = "/me/schedule";
    const missing = await get(s, path).expect(400);
    assert.deepEqual(missing.body, { code: "INVALID_REQUEST", error: "Invalid input.", fields: ["termId"] });
    await get(s, path + "?termId=bad").expect(400);
    await get(s, path + "?termId=" + termId + "&studentId=" + randomUUID()).expect(400);
    const historical = await db.term.findFirstOrThrow({ where: { startYear: 2025, season: "SPRING" } });
    const absent = await get(s, path + "?termId=" + historical.id).expect(404);
    assert.equal(absent.body.code, "NOT_FOUND");
    const anonymous = await api.get(base + path + "?termId=" + termId).expect(401);
    assert.equal(anonymous.body.code, "UNAUTHORIZED");
    const forbidden = await api.get(base + path).set("Origin", "https://invalid.example").expect(403);
    assert.equal(forbidden.body.code, "FORBIDDEN");
    const wrongType = await api.post(base + "/auth/login").set("Origin", config.WEB_ORIGIN)
      .type("form").send("test=true").expect("Access-Control-Allow-Origin", config.WEB_ORIGIN).expect(415);
    assert.equal(wrongType.body.code, "UNSUPPORTED_MEDIA_TYPE");
    const malformed = await api.post(base + "/auth/login").type("json").send("{").expect(400);
    assert.equal(malformed.body.code, "INVALID_REQUEST");
  });

  test("React session, filtered course, doctor announcement, student feed and logout", async () => {
    const origin = config.WEB_ORIGIN;
    await api.options(base + "/me/schedule").set("Origin", origin)
      .set("Access-Control-Request-Method", "GET").set("Access-Control-Request-Headers", "authorization")
      .expect("Access-Control-Allow-Origin", origin).expect("Access-Control-Allow-Credentials", "true").expect(204);
    const signed = await api.post(base + "/auth/login").set("Origin", origin)
      .send({ email: student + "@hnu.test", password: process.env.HNU_DEMO_PASSWORD }).expect(200);
    assert.deepEqual(Object.keys(signed.body).sort(), ["accessExpiresAt", "accessToken", "user"]);
    const cookie = signed.headers["set-cookie"][0].split(";")[0];
    const rotated = await api.post(base + "/auth/refresh").set("Cookie", cookie).set("Origin", origin)
      .send({}).expect(200);
    assert.deepEqual(Object.keys(rotated.body).sort(), ["accessExpiresAt", "accessToken"]);
    const user = rotated.body;
    await get(user, "/auth/me").expect(200, { user: signed.body.user });
    const termId = await latestTerm(user);
    const courses = await read(user, "/offerings?termId=" + termId);
    const intro = courses.find(c => c.course.code === "CSE101");
    const math = courses.find(c => c.course.code === "MATH101");
    const path = "/offerings/" + intro.id + "/posts";
    assert.deepEqual((await read(user, "/offerings/" + math.id + "/posts")).posts, []);
    const teacher = await login("nour");
    const publish = session => api.post(base + path).set("Authorization", "Bearer " + session.accessToken)
      .send({ kind: "ANNOUNCEMENT", title: "Course update", body: "New lab notes available." });
    const denied = await publish(user).expect(403);
    assert.equal(denied.body.code, "FORBIDDEN");
    const created = (await publish(teacher).expect(201)).body.data;
    assert.ok((await read(user, path)).posts.some(p => p.id === created.id && p.body === created.body));
    assert.equal(typeof created.publishedAt, "string");
    const out = await api.post(base + "/auth/logout").set("Origin", origin)
      .set("Authorization", "Bearer " + user.accessToken).send({}).expect(204);
    assert.equal(out.text, "");
    await get(user, "/auth/me").expect(401);
  });
}
