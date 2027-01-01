// Rehearsal only. Run from backend after npm run build with the local PostgreSQL service up.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import request from "supertest";
import { PrismaClient } from "../dist/generated/prisma/client.js";
import { createApp } from "../dist/app.js";
import { localUrl } from "../prisma/local-db.mjs";

const readData = async (file) =>
  JSON.parse(await readFile(new URL("../../docs/data/" + file, import.meta.url), "utf8"));
const pilot = await readData("HNU-ISE-Pilot.demo.json");
const catalog = await readData("HNU-ISE-Catalog.draft.json");
assert.equal(pilot.purpose, "LOCAL_SIMULATION_ONLY");
assert.equal(pilot.productionReady, false);
assert.ok([...pilot.staff, ...pilot.students].every((person) => person.email.endsWith("@hnu.test")));

test("ISE curriculum totals, prerequisite order and illustrative electives", () => {
  const lookup = new Map(catalog.courses.map((c) => [c.ref, c]));
  assert.equal(lookup.size, 67);
  assert.equal(catalog.courses.length, lookup.size);
  const core = catalog.courses.filter((c) => c.mandatory);
  const sum = (rows) => rows.reduce((n, c) => n + c.credits, 0);
  assert.equal(core.length, 48);
  assert.equal(sum(core), 126);
  assert.equal(sum(catalog.electiveSlots), 22);
  assert.equal(sum(catalog.terms), 148);
  assert.equal(catalog.terms.length, 9);
  for (const t of catalog.terms) {
    const rows = [...core, ...catalog.electiveSlots].filter((c) => c.sourcePage === t.sourcePage);
    assert.equal(sum(rows), t.credits);
    assert.equal(
      rows.reduce((n, c) => n + c.lectureHours + c.tutorialHours + c.labHours + c.workshopHours, 0),
      t.contactHours,
    );
  }
  for (const c of catalog.courses) {
    if (c.prerequisites === null) assert.ok(c.review.length);
    else for (const ref of c.prerequisites) assert.ok(lookup.get(ref)?.sourcePage < c.sourcePage);
  }
  for (const r of catalog.requirements) {
    const slots = catalog.electiveSlots.filter((s) => s.category === r.category);
    assert.equal(slots.length, r.choose);
    assert.equal(sum(slots), r.electiveCredits);
    assert.equal(catalog.courses.filter((c) => !c.mandatory && c.category === r.category).length, r.options);
  }
  const choices = catalog.exampleSelections.choices;
  assert.equal(new Set(choices.map((c) => c.ref)).size, 8);
  for (const s of catalog.electiveSlots) {
    const option = lookup.get(choices.find((c) => c.slot === s.placeholder).ref);
    assert.ok(!option.mandatory && option.category === s.category && option.credits === s.credits);
    assert.ok(option.prerequisites?.every((ref) => lookup.get(ref)?.sourcePage < s.sourcePage));
  }
  assert.equal(pilot.courses.length, 6);
  assert.equal(sum(pilot.courses), 16);
  for (const { plan, ...course } of pilot.courses) {
    const row = lookup.get(course.code);
    assert.equal(row.sourcePage, 13);
    for (const [key, value] of Object.entries(course)) assert.deepEqual(value, row[key]);
  }
});

test("Preparatory term on an isolated local PostgreSQL schema", async (t) => {
  const url = localUrl();
  url.search = "";
  const schema = "ise_pilot_" + randomUUID().replaceAll("-", "");
  const options = { connectionString: url.href, options: "-c search_path=" + schema };
  const sql = new pg.Client(options);
  const db = new PrismaClient({ adapter: new PrismaPg(options, { schema }) });
  await sql.connect();
  let created = false;
  t.after(async () => {
    try {
      await db.$disconnect();
      if (created) {
        await sql.query("ROLLBACK");
        await sql.query("DROP SCHEMA " + schema + " CASCADE");
      }
    } finally {
      await sql.end();
    }
  });
  await sql.query("CREATE SCHEMA " + schema);
  created = true;
  const dir = new URL("../prisma/migrations/", import.meta.url);
  for (const folder of (await readdir(dir)).filter((name) => /^\d+_/.test(name)).sort()) {
    const migration = await readFile(new URL(folder + "/migration.sql", dir), "utf8");
    await sql.query(migration.replace('CREATE SCHEMA IF NOT EXISTS "public";', ""));
  }
  const [check] = await db.$queryRawUnsafe("SELECT current_schema() AS name");
  assert.equal(check.name, schema);
  assert.equal(await db.user.count(), 0);
  const { rows } = await sql.query("SELECT $1::timestamp AT TIME ZONE $2 AS instant", [
    pilot.simulationClock,
    pilot.timeZone,
  ]);
  t.mock.timers.enable({ apis: ["Date"], now: rows[0].instant.getTime() });
  const api = request(
    createApp(db, async () => {
      throw new Error("No outbound mail for pilot tests");
    }),
  );
  const faculties = {},
    users = {},
    students = {},
    terms = {},
    courses = {},
    groups = {},
    sessions = {};
  for (const data of pilot.faculties) faculties[data.code] = (await db.faculty.create({ data })).id;
  const { facultyCode, ...program } = pilot.program;
  const facultyId = faculties[facultyCode];
  const programId = (await db.program.create({ data: { facultyId, ...program } })).id;
  const password = randomBytes(24).toString("hex");
  const salt = randomBytes(16);
  const passwordHash = ["scrypt", salt.toString("hex"), scryptSync(password, salt, 64).toString("hex")].join(
    "$",
  );
  let serial = 0;
  for (const person of [...pilot.staff, ...pilot.students]) {
    const { ref, email, nameEn, nameAr, employeeNo, role = "STUDENT", admissionYear } = person;
    users[ref] = await db.user.create({
      data: {
        email,
        nameEn,
        nameAr,
        employeeNo,
        role,
        state: "ACTIVE",
        verifiedAt: new Date(),
        passwordHash,
        facultyId: faculties[person.facultyCode] ?? null,
      },
    });
    if (role !== "STUDENT") continue;
    serial++;
    const studentNo = [admissionYear, facultyCode, program.code, String(serial).padStart(5, "0")].join("-");
    students[ref] = (
      await db.student.create({
        data: {
          admissionYear,
          serial,
          studentNo,
          userId: users[ref].id,
          currentProgramId: programId,
          admissionProgramId: programId,
        },
      })
    ).id;
  }
  const login = async (ref) => {
    const result = await api
      .post("/api/v1/auth/login")
      .send({ email: users[ref].email, password })
      .expect(200);
    sessions[ref] = result.body.accessToken;
  };
  for (const ref of ["SA", "FA1", "FA2", "ST01", "ST02", "ST03", "ST19", "ST20", "ST21", "D2"])
    await login(ref);
  const call = (ref, method, path) =>
    api[method]("/api/v1" + path).set("Authorization", "Bearer " + sessions[ref]);
  const write = async (action, input, ref = "SA") => {
    const res = await call(ref, "post", "/admin/academic/" + action + "?facultyId=" + facultyId).send(input);
    assert.equal(res.status, 200, action + ": " + JSON.stringify(res.body.error));
    return res.body.data.id;
  };
  const termId = await write("terms", pilot.term);
  const facultyTermId = await write("policies", { termId, ...pilot.policy });
  const levelId = await write("levels", { programId, ...pilot.level });
  for (const { plan, prerequisites, ...course } of pilot.courses) {
    assert.deepEqual(prerequisites, []);
    const courseId = await write("courses", { programId, ...course, requiredIds: [] });
    const { level, ...link } = plan;
    assert.equal(level, pilot.level.number);
    await write("plans", { programId, courseId, levelId, ...link });
    courses[course.code] = courseId;
  }
  for (const { ref, code, doctorRef, courseCode, capacity, lecture, sections, state } of pilot.offerings) {
    const group = {
      code,
      capacity,
      facultyTermId,
      doctorId: users[doctorRef].id,
      courseId: courses[courseCode],
    };
    const offeringId = await write("groups", { ...group, state: "DRAFT" });
    await write("meetings", { offeringId, sectionId: null, ...lecture });
    for (const section of sections) {
      const sectionId = await write("sections", {
        offeringId,
        programId,
        sectionCode: section.sectionCode,
        capacity: section.capacity,
        taIds: section.taRefs.map((id) => users[id].id),
      });
      await write("meetings", { offeringId, sectionId, ...section.meeting });
    }
    groups[ref] = { id: offeringId, ...group, state };
    await write("groups", groups[ref]);
  }
  for (const { ref, placement } of pilot.students) {
    const { advisorRef, level, ...rest } = placement;
    assert.equal(level, pilot.level.number);
    await write("placements", {
      facultyTermId,
      levelId,
      studentIds: [students[ref]],
      advisorId: users[advisorRef].id,
      overrideReason: null,
      ...rest,
    });
    terms[ref] = (await db.studentTerm.findFirstOrThrow({ where: { studentId: students[ref], termId } })).id;
  }
  assert.equal(await db.studentTerm.count(), 40);
  assert.equal(await db.offering.count(), 12);
  assert.equal(await db.section.count(), 16);
  assert.equal(await db.meeting.count(), 28);
  const preview = async (ref) =>
    (await call(ref, "get", "/me/registration-preview?termId=" + termId).expect(200)).body.data;
  const submit = async (ref, group) =>
    (
      await call(ref, "post", "/me/registration-requests")
        .send({ termId, offeringId: groups[group].id })
        .expect(201)
    ).body.data;
  const decide = (ref, id, decision = "APPROVE", note) =>
    call(ref, "post", "/admin/registration-requests/" + id + "/decision").send({ decision, note });
  const manual = (ref, group, actor) =>
    write("enroll", { studentTermId: terms[ref], offeringId: groups[group].id }, actor);
  const [approve, direct, reject, blocked, material, race] = pilot.examples;
  await t.test("pending, approval, manual enrollment, rejection and home faculty scope", async () => {
    const ask = await submit(approve.studentRef, approve.offeringRef);
    assert.equal(ask.status, "PENDING_REVIEW");
    assert.equal((await preview(approve.studentRef)).enrolledCredits, approve.expected.beforeCredits);
    assert.equal(ask.sectionId, null);
    await decide(approve.decisionByRef, ask.id).expect(200);
    const p = await preview(approve.studentRef);
    assert.equal(p.enrolledCredits, approve.expected.afterCredits);
    assert.equal(
      p.offerings.find((o) => o.offeringId === groups[approve.offeringRef].id).availableSeats,
      approve.expected.remainingGroupSeats,
    );
    const assigned = await db.enrollment.findUniqueOrThrow({
      where: { id: ask.id },
      include: { section: true },
    });
    assert.equal(assigned.section.sectionCode, approve.expected.sectionCode);
    assert.equal(assigned.section.capacity - 1, approve.expected.remainingSectionSeats);
    await manual(direct.studentRef, direct.offeringRef, direct.enrollByRef);
    assert.equal((await preview(direct.studentRef)).enrolledCredits, direct.expected.afterCredits);
    const denial = await submit(reject.studentRef, reject.offeringRef);
    await decide(reject.decisionByRef, denial.id, reject.decision, reject.reason).expect(200);
    const rejected = await db.enrollment.findUniqueOrThrow({ where: { id: denial.id } });
    assert.equal(rejected.status, "REJECTED");
    assert.equal(rejected.decisionNote, reject.reason);
    const pending = await submit(blocked.studentRef, blocked.offeringRef);
    await decide(blocked.decisionByRef, pending.id).expect(404);
    assert.equal(
      (await db.enrollment.findUniqueOrThrow({ where: { id: pending.id } })).status,
      "PENDING_REVIEW",
    );
  });
  await t.test("same course and doctor, distinct weekly material access", async () => {
    const { authorRef, offeringRef, weekNumber, title, body, expected } = material;
    const path = "/offerings/" + groups[offeringRef].id + "/posts";
    await call(authorRef, "post", path).send({ kind: "MATERIAL", weekNumber, title, body }).expect(201);
    for (const ref of expected.canRead)
      assert.equal((await call(ref, "get", path).expect(200)).body.data.posts[0].title, title);
    for (const ref of expected.cannotRead) await call(ref, "get", path).expect(404);
  });
  await t.test("a single seat is awarded on concurrent decisions", async () => {
    const group = groups[race.offeringRef];
    await write("groups", { ...group, capacity: race.overrideCapacityBeforeOpening, state: "DRAFT" });
    await write("groups", { ...group, capacity: race.overrideCapacityBeforeOpening });
    for (const ref of race.initialEnrollments) await manual(ref, race.offeringRef, "FA1");
    const pending = await Promise.all(
      race.simultaneousApprovals.map((item) => submit(item.studentRef, race.offeringRef)),
    );
    const results = await Promise.all(
      pending.map((row, i) => decide(race.simultaneousApprovals[i].decisionByRef, row.id)),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      await db.enrollment.count({ where: { offeringId: group.id, status: "ENROLLED" } }),
      race.expected.totalEnrolled,
    );
  });
  await t.test("a complete timetable for every section has 16 credits and 22 contact hours", async () => {
    for (const ref of ["ST04", "ST12", "ST23", "ST34"]) {
      const person = pilot.students.find((s) => s.ref === ref);
      const studentTermId = terms[ref];
      const all = pilot.offerings.filter((o) => o.code === person.placement.groupCode);
      for (const o of all) {
        const exists = await db.enrollment.count({
          where: { studentTermId, offeringId: groups[o.ref].id, status: "ENROLLED" },
        });
        if (!exists) await manual(ref, o.ref, "FA1");
      }
      const records = await db.enrollment.findMany({
        where: { studentTermId, status: "ENROLLED" },
        include: {
          section: { include: { meetings: true } },
          offering: { include: { meetings: { where: { sectionId: null } } } },
        },
      });
      assert.equal(records.length, 6);
      assert.equal(
        records.reduce((sum, row) => sum + Number(row.credits), 0),
        16,
      );
      const times = records.flatMap((r) => [...r.offering.meetings, ...(r.section?.meetings ?? [])]);
      assert.equal(
        times.reduce((sum, m) => sum + (m.endsAt - m.startsAt) / 3600000, 0),
        22,
      );
    }
  });
});
