import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import request from "supertest";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/client.js";
import { createApp } from "../dist/app.js";
import { seed } from "../prisma/seed.mjs";
import { localUrl } from "../prisma/local-db.mjs";
const catalog = async (file) =>
  JSON.parse(await readFile(new URL("../../docs/data/" + file, import.meta.url), "utf8"));

test("Academic package import on isolated PostgreSQL", async (t) => {
  const url = localUrl();
  url.search = "";
  const schema = "academic_test_" + randomUUID().replaceAll("-", "");
  const options = { connectionString: url.href, options: "-c search_path=" + schema };
  const sql = new pg.Client(options),
    db = new PrismaClient({ adapter: new PrismaPg(options, { schema }) });
  await sql.connect();
  await sql.query("CREATE SCHEMA " + schema);
  t.after(async () => {
    await db.$disconnect();
    await sql.query("DROP SCHEMA " + schema + " CASCADE");
    await sql.end();
  });
  const dir = new URL("../prisma/migrations/", import.meta.url);
  for (const folder of (await readdir(dir)).filter((n) => /^\d+_/.test(n)).sort()) {
    const migration = await readFile(new URL(folder + "/migration.sql", dir), "utf8");
    await sql.query(migration.replace('CREATE SCHEMA IF NOT EXISTS "public";', ""));
  }
  await seed(db);
  const api = request(createApp(db, async () => {}));
  const login = async (h) =>
    (
      await api
        .post("/api/v1/auth/login")
        .send({ email: h + "@hnu.test", password: process.env.HNU_DEMO_PASSWORD })
        .expect(200)
    ).body;
  const [root, eng, cs, doc, student, stranger] = await Promise.all(
    ["superadmin", "admin.eng", "admin.cs", "nour", "2026-01-03-00001", "2026-02-01-00001"].map(login),
  );
  const call = (who, method, path) =>
    api[method]("/api/v1" + path).set("Authorization", "Bearer " + who.accessToken);
  const path = "/admin/academic/imports";
  const preview = async (pkg, who = eng, status = 200) =>
    (
      await call(who, "post", path + "/preview")
        .send({ package: pkg })
        .expect(status)
    ).body.data;
  const save = async (pkg, report, who = eng, status = 200) =>
    (
      await call(who, "post", path + "/apply")
        .send({ package: pkg, preview: report.preview, confirmed: true })
        .expect(status)
    ).body.data;
  const sample = await catalog("HNU-ISE-Prep-2026.pilot.json");
  const plan = structuredClone(sample);
  plan.program.electiveCredits = 12;
  const before = await db.course.count();
  await t.test(
    "draft, unresolved fields, invalid scope, duplicate codes, cycles and unknown prerequisites are blocked",
    async () => {
      const draft = await preview(await catalog("HNU-ISE-Catalog.draft.json"));
      assert.ok(!draft.valid && draft.rows.length >= 6);
      await preview(plan, doc, 403);
      await preview(plan, student, 403);
      await preview(plan, cs, 403);
      for (const change of [
        (p) => (p.courses[0].prerequisites = null),
        (p) => (p.courses[0].titleAr = ""),
        (p) => (p.courses[0].sourcePage = 0),
        (p) => (p.courses[1].code = p.courses[0].code),
        (p) => (p.courses[0].prerequisites = ["UNLISTED"]),
        (p) => {
          p.courses[0].prerequisites = [p.courses[1].code];
          p.courses[1].prerequisites = [p.courses[0].code];
        },
        (p) => (p.coverage = "FULL"),
        (p) => (p.courses[0].code = "CSE101"),
      ]) {
        const bad = structuredClone(plan);
        change(bad);
        const report = await preview(bad);
        assert.equal(report.valid, false);
        if (report.preview) await save(bad, report, eng, 409);
      }
      assert.equal(await db.course.count(), before);
      assert.equal(await db.academicImport.count(), 0);
    },
  );
  await t.test(
    "partial curriculum preserves separate credit and contact totals, stable ids and audit metadata",
    async () => {
      const report = await preview(plan);
      assert.ok(report.valid, JSON.stringify(report.rows));
      assert.equal(report.totals.credits, 16);
      assert.equal(report.totals.contactHours, 22);
      assert.equal(await db.course.count(), before);
      const altered = structuredClone(plan);
      altered.courses[0].titleEn = "Renamed";
      await save(altered, report, eng, 409);
      const runs = await Promise.all([save(plan, report), save(plan, report)]);
      assert.equal(runs[0].id, runs[1].id);
      assert.equal(runs.filter((x) => x.created > 0).length, 1);
      assert.equal(await db.course.count(), before + 6);
      const repeat = await preview(plan);
      assert.ok(repeat.existing && repeat.rows.every((r) => r.state === "MATCH"));
      assert.equal((await save(plan, repeat)).created, 0);
      assert.equal(await db.auditEvent.count({ where: { action: "import_curriculum" } }), 1);
      await call(cs, "get", path + "/" + repeat.id).expect(404);
      await call(eng, "get", path + "?facultyId=" + cs.user.facultyId).expect(403);
      assert.equal(
        (await call(eng, "get", path + "/" + repeat.id)).body.data.snapshot.package.courses[0].sourcePage,
        13,
      );
      const conflict = await preview(altered);
      assert.ok(!conflict.valid);
      const more = structuredClone(plan);
      more.version = "ISE-v2";
      more.courses.push({ ...plan.courses[0], code: "NEWCODE", prerequisites: [plan.courses[0].code] });
      more.courses[1].credits = 2;
      const mixed = await preview(more);
      await save(more, mixed, eng, 409);
      assert.equal(await db.course.count({ where: { code: "NEWCODE" } }), 0);
      more.courses[1].credits = plan.courses[1].credits;
      const updated = await preview(more);
      await save(more, updated);
      assert.equal(await db.prerequisite.count({ where: { course: { code: "NEWCODE" } } }), 1);
    },
  );
  await t.test(
    "only the university can provision a new faculty and its program in one operation",
    async () => {
      const newPlan = structuredClone(plan);
      newPlan.faculty = { ...plan.faculty, code: "91", name: "Test Faculty" };
      newPlan.program.name = "Test Engineering";
      newPlan.courses = newPlan.courses.slice(0, 1);
      await preview(newPlan, eng, 403);
      const report = await preview(newPlan, root);
      assert.ok(report.valid);
      await save(newPlan, report, root);
      assert.equal(await db.programCourse.count({ where: { program: { faculty: { code: "91" } } } }), 1);
    },
  );
  const target = { startYear: 2026, season: "FALL" };
  const term = await db.term.findFirstOrThrow({ where: target });
  const endpoint = "/me/registration-preview?termId=" + term.id;
  const eligible = async () => (await call(student, "get", endpoint).expect(200)).body.data;
  const attempt = {
    startYear: 2024,
    season: "FALL",
    sourcePage: 2,
    sourceCode: "CS-01",
    courseCode: "CSE101",
    credits: 3,
    percentage: 53,
    grade: "F",
    scaleVersion: 1,
    publishedAt: "2025-01-21T11:00:00Z",
  };
  const history = {
    kind: "HISTORY",
    schemaVersion: 1,
    status: "PILOT",
    cohort: 2026,
    version: "transfer-1",
    source: "Transcript QA",
    facultyCode: "01",
    programCode: "03",
    target,
    students: [
      {
        studentNo: student.user.student.studentNo,
        expectedAttempts: 3,
        earnedCredits: 3,
        attempts: [
          attempt,
          { ...attempt, startYear: 2025, percentage: 86, grade: "B+", publishedAt: "2026-01-21T11:00:00Z" },
          {
            ...attempt,
            startYear: 2025,
            season: "SPRING",
            sourceCode: "MA-10",
            courseCode: "MATH101",
            percentage: null,
            grade: "W",
            publishedAt: "2026-06-21T11:00:00Z",
          },
        ],
      },
    ],
  };
  await t.test(
    "a returning student without published history cannot use the freshman credit limit",
    async () => {
      const original = await db.student.findUniqueOrThrow({ where: { id: student.user.student.id } });
      const year = original.admissionYear;
      const extended = await db.term.create({
        data: {
          startYear: year + 1,
          season: "FALL",
          startsOn: new Date("2027-09-20"),
          endsOn: new Date("2028-01-19"),
        },
      });
      const originalPolicy = await db.facultyTerm.findFirstOrThrow({
        where: { termId: term.id, facultyId: eng.user.facultyId },
      });
      const { id, createdAt, termId, ...policy } = originalPolicy;
      const future = await db.facultyTerm.create({ data: { ...policy, termId: extended.id } });
      const level = await db.level.findFirstOrThrow({ where: { programId: original.currentProgramId } });
      await db.studentTerm.create({
        data: { studentId: original.id, termId: extended.id, facultyTermId: future.id, levelId: level.id },
      });
      const result = await call(student, "get", "/me/registration-preview?termId=" + extended.id).expect(200);
      assert.equal(result.body.data.creditLimit, null);
    },
  );
  await t.test(
    "transcript mismatch quarantines the complete batch and prevents cross-faculty access",
    async () => {
      await preview(history, cs, 403);
      for (const change of [
        (s) => (s.expectedAttempts = 4),
        (s) => (s.earnedCredits = 9),
        (s) => (s.attempts[0].grade = "A"),
        (s) => (s.attempts[0].scaleVersion = 99),
        (s) => (s.studentNo = stranger.user.student.studentNo),
        (s) => (s.attempts[0].courseCode = "UNKNOWN"),
        (s) => (s.attempts[0].startYear = 2026),
        (s) => (s.attempts[0].publishedAt = "2200-01-01T00:00:00Z"),
      ]) {
        const bad = structuredClone(history);
        change(bad.students[0]);
        const report = await preview(bad);
        assert.ok(!report.valid);
        await save(bad, report, eng, 409);
      }
      assert.equal(await db.priorAttempt.count(), 0);
    },
  );
  await t.test(
    "published equivalents affect prerequisites and repeat policy only for the right student",
    async () => {
      const getAdvanced = (d) => d.offerings.find((x) => x.course.code === "CSE102");
      assert.deepEqual(getAdvanced(await eligible()).missingPrerequisites, ["CSE101"]);
      const report = await preview(history);
      assert.ok(report.valid, JSON.stringify(report.rows));
      const applied = await save(history, report);
      assert.equal(applied.created, 3);
      assert.equal((await save(history, await preview(history))).created, 0);
      assert.equal(await db.priorAttempt.count(), 3);
      const after = await eligible();
      assert.deepEqual(getAdvanced(after).missingPrerequisites, []);
      assert.equal(after.creditLimit, 21);
      const results = (await call(student, "get", "/me/prior-attempts").expect(200)).body.data;
      assert.deepEqual(results.map((a) => a.band.code).sort(), ["B+", "F", "W"]);
      assert.equal((await call(stranger, "get", "/me/prior-attempts")).body.data.length, 0);
      await call(cs, "get", path + "/" + applied.id).expect(404);
    },
  );
  await t.test("new scale versions do not change earlier assignments", async () => {
    const route = "/admin/academic/scales?facultyId=" + eng.user.facultyId;
    const grades = (await call(eng, "get", route)).body.data.defaults;
    await call(cs, "post", route).send(grades).expect(403);
    await call(eng, "post", route)
      .send(grades.map((b, i) => (i === 1 ? { ...b, minPct: 99 } : b)))
      .expect(409);
    await call(eng, "post", route).send(grades).expect(200);
    assert.equal(await db.gradeBand.count({ where: { facultyId: eng.user.facultyId, version: 2 } }), 17);
    assert.equal(await db.priorAttempt.count({ where: { band: { version: 1 } } }), 3);
  });
});
