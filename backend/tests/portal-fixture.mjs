// Serve the production React build with Express and a disposable PostgreSQL schema.
import assert from "node:assert/strict";
import { fixtureGrader } from "./grading-fixture.mjs";
import { once } from "node:events";
import { cleanupMaterials, teachBothGroups } from "./material-storage.mjs";
import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import express from "express";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/client.js";

// On Windows, port 0 can allocate a port blocked by browsers (e.g. 1723).
// Bind the test server directly so parallel suites cannot claim a checked port.
async function listenForBrowser(site, registrationDemo) {
  for (let attempt = 0; ; attempt++) {
    const port = registrationDemo ? 5190 : randomInt(20000, 45000);
    const server = site.listen(port, "127.0.0.1");
    try {
      await once(server, "listening");
      return server;
    } catch (error) {
      if (registrationDemo || attempt >= 9 || !["EADDRINUSE", "EACCES"].includes(error.code)) throw error;
    }
  }
}

export async function startPortal({ registrationDemo = false, webOrigin, grading } = {}) {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
  const { localUrl } = await import("../prisma/local-db.mjs");
  const { seed } = await import("../prisma/seed.mjs");
  const url = localUrl();
  url.search = "";
  const schema = "portal_test_" + randomUUID().replaceAll("-", "");
  const options = { connectionString: url.href, options: "-c search_path=" + schema };
  const sql = new pg.Client(options);
  const db = new PrismaClient({ adapter: new PrismaPg(options, { schema }) });
  const site = express();
  const mail = [];
  let server, stopBatch, created = false;
  async function stop() {
    stopBatch?.();
    if (server) {
      server.closeAllConnections();
      server.close();
    }
    await db.$disconnect();
    await cleanupMaterials();
    if (created) {
      await sql.query("ROLLBACK");
      await sql.query("DROP SCHEMA " + schema + " CASCADE");
    }
    await sql.end();
  }
  try {
    await sql.connect();
    await sql.query("CREATE SCHEMA " + schema);
    created = true;
    const dir = new URL("../prisma/migrations/", import.meta.url);
    for (const folder of (await readdir(dir)).filter(n => /^\d+_/.test(n)).sort()) {
      const migration = await readFile(new URL(folder + "/migration.sql", dir), "utf8");
      await sql.query(migration.replace('CREATE SCHEMA IF NOT EXISTS "public";', ""));
    }
    const [check] = await db.$queryRawUnsafe("SELECT current_schema() AS name");
    assert.equal(check.name, schema);
    assert.equal(await db.user.count(), 0);
    await seed(db);
    if (!registrationDemo) await teachBothGroups(db);
    const invited = "portal-invite@hnu.test";
    const faculty = await db.faculty.findFirstOrThrow();
    await db.user.create({ data: { email: invited, employeeNo: "PORTAL-01", state: "INVITED",
      role: "TA", facultyId: faculty.id, nameEn: "Invite Test", nameAr: "اختبار" } });
    // Only the disposable schema gets an open window. Never edit the local university calendar.
    async function openRegistration(period="normal") {
      const day = n => new Date(Date.now() + n * 86400000);
      const policies = await db.facultyTerm.updateMany({
        where: { term: { startYear: 2026, season: "FALL" } },
        data: { registerFrom: day(-6), registerUntil: day(period==="normal"?6:-4), addDropFrom: day(period==="normal"?6:-3),
          addDropUntil: day(period==="withdraw"?-1:10), lateUntil: null, withdrawUntil: day(12) },
      });
      assert.equal(policies.count, 2);
    }
    if (registrationDemo) await openRegistration();
    server = await listenForBrowser(site, registrationDemo);
    const origin = "http://127.0.0.1:" + server.address().port;
    process.env.WEB_ORIGIN = webOrigin ?? origin;
    const { createApp } = await import("../dist/app.js");
    const api = createApp(db, async (to, purpose, code) => { mail.push({ to, purpose, code }); });
    api.locals.grading = grading ?? fixtureGrader();
    site.use((req,res,next) => req.path.startsWith("/api/") ? api(req,res,next) : next());
    const dist = fileURLToPath(new URL("../../frontend/dist/", import.meta.url));
    site.use(express.static(dist));
    site.get("/{*path}", (_req,res) => res.sendFile("index.html", { root: dist }));
    async function openTeaching(weekday = 3) {
      const original = await db.offering.findFirstOrThrow({
        where: { course: { code: "CSE101" }, code: "A", state: "OPEN" },
        include: { enrollments: { where: { studentTerm: { student: { studentNo: "2026-01-03-00001" } } } } },
      });
      const ta = await db.user.findUniqueOrThrow({ where: { email: "hana.ta@hnu.test" } });
      const course = await db.course.create({ data: { code: "TST777", titleEn: "Robotic System Programming",
        credits: 2, lectureHours: 2, tutorialHours: 0, labHours: 2, workshopHours: 0 } });
      const g = await db.offering.create({ data: { courseId: course.id, code: "Z", state: "OPEN",
        doctorId: original.doctorId, capacity: 10, facultyTermId: original.facultyTermId } });
      const section = await db.section.create({ data: { offeringId: g.id, groupCode: "Z", sectionCode: "1", capacity: 10 } });
      await db.sectionTa.create({data:{sectionId:section.id, taId: ta.id}});
      await db.meeting.create({data:{offeringId:g.id,sectionId:section.id,kind:"LAB",weekday,
        startsAt:new Date("1970-01-01T13:00Z"),endsAt:new Date("1970-01-01T15:00Z"),room:"T777"}});
      await db.enrollment.create({data:{offeringId:g.id,sectionId:section.id,courseId:course.id,
        studentTermId:original.enrollments[0].studentTermId,status:"ENROLLED",credits:2,registeredAt:new Date()}});
    }
    async function openBatch(document) {
      const { batchFixture } = await import("./batch-fixture.mjs");
      const { startBatchWorker } = await import("../dist/modules/teaching/aiQueue.js");
      const fixture = await batchFixture(db, 4, document);
      stopBatch = startBatchWorker(db, api.locals.grading);
      return fixture;
    }
    return { origin, mail, invited, openRegistration, openTeaching, openBatch, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}
