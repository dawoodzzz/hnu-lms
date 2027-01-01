import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma } from "../dist/generated/prisma/client.js";
import { academicHistory, chooseSection, registrationWindow } from "../dist/modules/registration/policy.js";

const codes = row => row.reasons.map(r => r.code);
const byCode = (preview, code, group = "A") =>
  preview.offerings.find(o => o.course.code === code && o.offeringCode === group);
const decimal = n => new Prisma.Decimal(n);

export function registrationTests({ as, db, sql, login }) {
  test("credit caps distinguish no GPA from zero and keep the best published attempt", () => {
    const policy = { lowCutoff: decimal(2), highCutoff: decimal(3), lowLimit: 12, standardLimit: 18,
      highLimit: 21, entrantLimit: 16 };
    const row = (courseId, points, credits = 3) => ({
      courseId, credits: decimal(credits), status: "COMPLETED",
      band: { points: decimal(points), passes: points > 0, gpaMode: "COUNT" },
    });
    const history = (...enrollments) => academicHistory([{ enrollments }], policy);
    assert.equal(academicHistory([], policy).limit, 16);
    assert.equal(history().limit, null);
    assert.equal(history(row("A", 0)).limit, 12);
    assert.equal(history(row("A", 2)).limit, 18);
    assert.equal(history(row("A", 3)).limit, 21);
    const improved = history(row("A", 1), row("A", 3.3), row("B", 4, 2));
    assert.equal(improved.cgpa.toString(), "3.58");
    const pending = row("B", 0);
    pending.band.gpaMode = "PENDING";
    assert.equal(history(row("A", 3), pending).limit, null);
  });

  test("registration windows use inclusive starts and exclusive ends, with add/drop priority", () => {
    const times = { registerFrom: 1, registerUntil: 4, addDropFrom: 5, addDropUntil: 9, lateUntil: 7 };
    assert.deepEqual([0, 1, 4, 5, 9].map(t => registrationWindow(times, t)),
      ["CLOSED", "REGISTRATION", "LATE", "ADD_DROP", "CLOSED"]);
  });

  test("fixed sections, repeat alternatives and time conflicts respect adjacent slots", () => {
    const section = (id, sectionCode, left, start) => ({ id, sectionCode, groupCode: "A",
      capacity: 6, _count: { enrollments: 6 - left }, meetings: [{ weekday: 3, startsAt: start, endsAt: start + 1 }] });
    const busy = [{ weekday: 3, startsAt: 10, endsAt: 11 }];
    const labs = [section("1", "1", 0, 8), section("2", "2", 5, 10), section("3", "3", 3, 11), section("4", "4", 2, 12)];
    assert.equal(chooseSection(labs, "A", "1", false, busy).reason, "SECTION_FULL");
    assert.equal(chooseSection(labs, "A", "2", false, busy).reason, "TIMETABLE_CONFLICT");
    assert.equal(chooseSection(labs, "A", "1", true, busy).section.id, "3");
    assert.equal(chooseSection(labs, "B", "1", false, busy).reason, "NO_MATCHING_SECTION");
  });

  test("student registration preview and database guards", async t => {
    // Every record below lives in the API suite's randomly named disposable schema.
    const fresh = await login("2026-01-03-00001");
    const returning = await login("2025-01-03-00001");
    const doctor = await login("nour");
    const [term] = (await as(fresh, "/me/terms").expect(200)).body.data;
    const termId = term.id;
    const endpoint = "/me/registration-preview?termId=" + termId;
    const preview = async (student, extra = "") => (await as(student, endpoint + extra).expect(200)).body.data;
    const home = await db.studentTerm.findUniqueOrThrow({
      where: { studentId_termId: { studentId: fresh.user.student.id, termId } },
    });
    const current = await db.studentTerm.findUniqueOrThrow({
      where: { studentId_termId: { studentId: returning.user.student.id, termId } },
    });
    const old = await db.offering.findFirstOrThrow({ where: { state: "CLOSED" } });
    const advanced = await db.offering.findFirstOrThrow({ where: { course: { code: "CSE102" }, state: "OPEN" } });
    const writing = await db.offering.findFirstOrThrow({ where: { course: { code: "ENG101" }, state: "OPEN" } });
    const updatePolicy = data => db.facultyTerm.update({ where: { id: home.facultyTermId }, data });
    const at = n => new Date(Date.now() + n * 86400000);
    await updatePolicy({ registerFrom: at(-20), registerUntil: at(-10), lateUntil: null,
      addDropFrom: at(-8), addDropUntil: at(-5), withdrawUntil: at(10) });

    await t.test("protects identity, excludes unplanned courses and rejects another term", async () => {
      await as(doctor, "/me/terms").expect(403);
      await as(doctor, endpoint).expect(403);
      await as(fresh, "/me/registration-preview").expect(400);
      await as(fresh, endpoint + "&studentId=" + returning.user.student.id).expect(400);
      await as(fresh, endpoint + "&now=2026-09-01").expect(400);
      await as(fresh, "/me/registration-preview?termId=" + randomUUID()).expect(404);
      await as(fresh, endpoint + "&offeringId=" + old.id).expect(404);
      const data = await preview(fresh);
      assert.equal(data.window, "CLOSED");
      assert.ok(data.offerings.length > 0 && data.offerings.every(o => !o.eligible && codes(o).includes("WINDOW_CLOSED")));
      const computing = await login("2026-02-01-00001");
      assert.ok(!byCode(await preview(computing), "MEC101"));
      assert.doesNotMatch(JSON.stringify(data), /studentNo|studentId|passwordHash|@hnu.test/);
    });

    await updatePolicy({ registerFrom: at(-1), registerUntil: at(1), addDropFrom: at(2),
      addDropUntil: at(3), withdrawUntil: at(4) });
    await t.test("applies home rules to shared teaching, shows missing codes and never reserves a seat", async () => {
      const before = await db.enrollment.findMany({ orderBy: { id: "asc" } });
      const data = await preview(fresh);
      assert.equal(data.window, "REGISTRATION");
      assert.equal(data.creditLimit, 18);
      assert.equal(data.enrolledCredits, 6);
      assert.equal(data.remainingCredits, 12);
      assert.deepEqual(byCode(data, "CSE102").missingPrerequisites, ["CSE101"]);
      assert.ok(codes(byCode(data, "CSE102")).includes("MISSING_PREREQUISITE"));
      assert.ok(codes(byCode(data, "CSE101", "B")).includes("ALREADY_ENROLLED"));
      assert.ok(codes(byCode(data, "CSE101")).includes("OFFERING_FULL"));
      assert.equal(byCode(data, "ENG101").eligible, true);
      assert.equal((await preview(fresh, "&offeringId=" + writing.id)).offerings.length, 1);
      assert.deepEqual(await db.enrollment.findMany({ orderBy: { id: "asc" } }), before);
    });

    await t.test("enforces limits, avoids clashes and keeps inactive accounts ineligible", async () => {
      await updatePolicy({ entrantLimit: 7 });
      assert.ok(codes(byCode(await preview(fresh), "ENG101")).includes("CREDIT_LIMIT_EXCEEDED"));
      await updatePolicy({ entrantLimit: 18 });
      const slot = await db.meeting.findFirstOrThrow({ where: { offeringId: writing.id } });
      await db.meeting.update({ where: { id: slot.id }, data: { weekday: 2,
        startsAt: new Date("1970-01-01T10:00Z"), endsAt: new Date("1970-01-01T12:00Z") } });
      assert.ok(codes(byCode(await preview(fresh), "ENG101")).includes("TIMETABLE_CONFLICT"));
      await db.meeting.update({ where: { id: slot.id }, data: { weekday: slot.weekday, startsAt: slot.startsAt, endsAt: slot.endsAt } });
      await db.student.update({ where: { id: home.studentId }, data: { status: "SUSPENDED" } });
      assert.ok((await preview(fresh)).offerings.every(o => !o.eligible && codes(o).includes("STUDENT_INACTIVE")));
      await db.student.update({ where: { id: home.studentId }, data: { status: "ACTIVE" } });
    });

    await t.test("PostgreSQL refuses unrelated terms and missing prerequisites, including waitlist promotion", async () => {
      const insert = (offer, status, studentTermId = home.id) => sql.query(
        "INSERT INTO enrollments (student_term_id,offering_id,course_id,status,credits,registered_at,queued_at) " +
        "VALUES ($1,$2,$3,$4,3,now(),now()) RETURNING id", [studentTermId, offer.id, offer.courseId, status]);
      const invalid = constraint => ({ code: "23514", constraint });
      await assert.rejects(insert(old, "enrolled", current.id), invalid("enrollment_term_match"));
      await assert.rejects(insert(advanced, "enrolled"), invalid("enrollment_prerequisites"));
      const wait = (await insert(advanced, "waitlisted")).rows[0];
      await assert.rejects(sql.query("UPDATE enrollments SET status='enrolled' WHERE id=$1", [wait.id]),
        invalid("enrollment_prerequisites"));
      assert.equal((await db.enrollment.findUniqueOrThrow({ where: { id: wait.id } })).status, "WAITLISTED");
      await assert.rejects(sql.query("UPDATE offerings SET faculty_term_id=$1 WHERE id=$2", [old.facultyTermId, advanced.id]),
        invalid("registration_parent_in_use"));
    });

    await t.test("a failing grade and a future result do not count as a pass, every prerequisite is required", async () => {
      const key = { studentTermId: current.id, offeringId: advanced.id };
      await db.enrollment.updateMany({ where: key, data: { status: "DROPPED" } });
      const past = await db.enrollment.findFirstOrThrow({ where: { studentTerm: { studentId: current.studentId },
        course: { code: "CSE101" }, band: { passes: true } } });
      await db.enrollment.update({ where: { id: past.id }, data: { publishedAt: at(2) } });
      const failed = await preview(returning);
      assert.equal(failed.creditLimit, 12);
      assert.deepEqual(byCode(failed, "CSE102").missingPrerequisites, ["CSE101"]);
      await assert.rejects(sql.query("UPDATE enrollments SET status='enrolled' WHERE student_term_id=$1 AND offering_id=$2",
        [current.id, advanced.id]), { code: "23514", constraint: "enrollment_prerequisites" });
      await db.enrollment.update({ where: { id: past.id }, data: { publishedAt: past.publishedAt } });
      const passed = await preview(returning);
      assert.equal(passed.creditLimit, 21);
      assert.equal(byCode(passed, "CSE102").eligible, true);
      await updatePolicy({ allowImprovement: false });
      assert.ok(codes(byCode(await preview(returning), "CSE101", "B")).includes("IMPROVEMENT_DISABLED"));
      await db.prerequisite.create({ data: { courseId: advanced.courseId, requiredCourseId: writing.courseId } });
      const incomplete = byCode(await preview(returning), "CSE102");
      assert.deepEqual(incomplete.missingPrerequisites, ["ENG101"]);
      assert.equal(incomplete.eligible, false);
      await assert.rejects(sql.query("UPDATE enrollments SET status='enrolled' WHERE student_term_id=$1 AND offering_id=$2",
        [current.id, advanced.id]), { code: "23514", constraint: "enrollment_prerequisites" });
    });
  });
}
