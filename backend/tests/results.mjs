import { test } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "../dist/generated/prisma/client.js";
import { summarize } from "../dist/modules/registration/policy.js";
import { courseExport } from "../dist/modules/teaching/export.js";
import { readSheet } from "read-excel-file/node";

export function resultTests({ db, api, login }) {
  test("Final results and graduation rules", async (t) => {
    const engineering = await db.faculty.findFirstOrThrow({
      where: { code: "01" },
    });
    const program = await db.program.create({
      data: {
        facultyId: engineering.id,
        code: "93",
        name: "Assessment test",
        graduationCredits: 9,
        electiveCredits: 0,
      },
    });
    await db.level.create({
      data: { programId: program.id, number: 0, label: "Entry", minCredits: 0 },
    });
    const example = await db.user.findFirstOrThrow({
      where: { email: "2026-01-03-00001@hnu.test" },
    });
    for (const i of [1, 2, 3]) {
      const studentNo = "2026-01-93-0000" + i;
      const person = await db.user.create({
        data: {
          email: studentNo + "@hnu.test",
          nameEn: "Learner " + i,
          nameAr: "طالب " + i,
          role: "STUDENT",
          state: "ACTIVE",
          verifiedAt: new Date(),
          passwordHash: example.passwordHash,
        },
      });
      await db.student.create({
        data: {
          userId: person.id,
          admissionProgramId: program.id,
          currentProgramId: program.id,
          admissionYear: 2026,
          serial: i,
          studentNo,
        },
      });
    }
    const [doc, other, ta, a, cs, root, u, v, w] = await Promise.all(
      [
        "nour",
        "aly",
        "hana.ta",
        "admin.eng",
        "admin.cs",
        "superadmin",
        "2026-01-93-00001",
        "2026-01-93-00002",
        "2026-01-93-00003",
      ].map(login),
    );
    const call = (s, method, path) =>
      api[method]("/api/v1" + path).set(
        "Authorization",
        "Bearer " + s.accessToken,
      );
    const get = async (s, path) =>
      (await call(s, "get", "/results" + path).expect(200)).body.data;
    const post = (s, path, data) =>
      call(s, "post", "/results" + path).send(data);
    const decide = (s, data) => post(s, "/decisions", data);
    const facultyId = a.user.facultyId;
    const people = await Promise.all(
      [u, v, w].map((s) =>
        db.student.findFirstOrThrow({ where: { userId: s.user.id } }),
      ),
    );
    const programId = people[0].currentProgramId;
    const level = await db.level.findFirstOrThrow({
      where: { programId },
      orderBy: { minCredits: "asc" },
    });
    async function semester(season, startsOn, endsOn) {
      const term = await db.term.create({
        data: {
          season,
          startYear: 2026,
          startsOn: new Date(startsOn),
          endsOn: new Date(endsOn),
        },
      });
      const day = (n) => new Date(Date.now() + n * 86400000);
      return db.facultyTerm.create({
        data: {
          termId: term.id,
          facultyId,
          registerFrom: day(-8),
          registerUntil: day(2),
          addDropFrom: day(3),
          addDropUntil: day(9),
          withdrawUntil: day(17),
          lowCutoff: 2,
          highCutoff: 3,
          lowLimit: 12,
          standardLimit: 18,
          highLimit: 21,
          entrantLimit: 18,
          allowImprovement: true,
          scaleVersion: 1,
        },
      });
    }
    const ft = await semester("SPRING", "2027-02-01", "2027-06-01"),
      next = await semester("SUMMER", "2027-07-01", "2027-08-31");
    for (const s of people)
      await db.studentTerm.create({
        data: {
          studentId: s.id,
          termId: ft.termId,
          facultyTermId: ft.id,
          levelId: level.id,
          advisorId: doc.user.id,
        },
      });
    async function group(code, term, weekday, requires = []) {
      const c = await db.course.create({
        data: {
          code,
          titleEn: code,
          credits: 3,
          lectureHours: 2,
          tutorialHours: 0,
          labHours: 0,
          workshopHours: 0,
        },
      });
      await db.programCourse.create({
        data: {
          programId,
          courseId: c.id,
          category:
            code === "ELC1607"
              ? "PROJECT"
              : code === "ELC1609"
                ? "TRAINING"
                : "GENERAL",
          mandatory: term.id === ft.id,
        },
      });
      for (const prior of requires)
        await db.prerequisite.create({
          data: { courseId: c.id, requiredCourseId: prior.courseId },
        });
      const o = await db.offering.create({
        data: {
          facultyTermId: term.id,
          courseId: c.id,
          doctorId: doc.user.id,
          code: "A",
          capacity: 12,
          state: "OPEN",
        },
      });
      await db.meeting.create({
        data: {
          offeringId: o.id,
          weekday,
          kind: "LECTURE",
          room: code,
          startsAt: new Date("1970-01-01T10:00Z"),
          endsAt: new Date("1970-01-01T12:00Z"),
        },
      });
      return o;
    }
    const math = await group("GEN0002", ft, 1),
      el1 = await group("ELC1607", ft, 2),
      el2 = await group("ELC1609", ft, 3);
    const math2 = await group("GEN0007", next, 1, [math]),
      embedded = await group("ELC2609", next, 2, [el1, el2]);
    async function join(s, o, p = ft) {
      const response = await call(s, "post", "/me/registration-requests").send({
        termId: p.termId,
        offeringId: o.id,
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const id = response.body.data.id;
      await call(a, "post", "/admin/registration-requests/" + id + "/decision")
        .send({ decision: "APPROVE" })
        .expect(200);
      return id;
    }
    const show = async (s, id) =>
      (await get(s, "/roster?termId=" + ft.termId)).find((e) => e.id === id);
    const submit = (id, percentage, version = 0) => ({
      action: "SUBMIT",
      source: "MANUAL",
      enrollmentId: id,
      version,
      percentage,
      reason: "Verified examination record",
    });
    const act = (id, revisionId, action) => ({
      enrollmentId: id,
      revisionId,
      action,
    });
    async function publish(id, percentage, version = 0) {
      await decide(doc, submit(id, percentage, version)).expect(200);
      const rev = (await show(a, id)).history[0].id;
      await decide(a, act(id, rev, "APPROVE")).expect(200);
      await decide(root, act(id, rev, "PUBLISH")).expect(200);
    }
    const close = {
      action: "CLOSE",
      id: ft.id,
      reason: "All student outcomes checked",
    };
    const first = await join(u, math),
      fail = await join(v, math),
      one = await join(w, el1),
      both1 = await join(u, el1),
      both2 = await join(u, el2);
    await t.test(
      "separate doctor, reviewer and advisee scopes, withheld grades, returns and re-submission",
      async () => {
        await post(a, "/terms", close).expect(409);
        await call(ta, "get", "/results/terms").expect(403);
        await decide(other, submit(first, 99)).expect(404);
        await decide(doc, submit(first, 101)).expect(400);
        await decide(doc, submit(first, 59.99)).expect(200);
        const rev = (await show(a, first)).history[0].id;
        await decide(doc, act(first, rev, "APPROVE")).expect(403);
        await decide(cs, act(first, rev, "APPROVE")).expect(404);
        await decide(a, act(first, rev, "PUBLISH")).expect(409);
        await decide(a, {
          ...act(first, rev, "RETURN"),
          reason: "Verify the final exam",
        }).expect(200);
        await decide(doc, submit(first, 60, 1)).expect(200);
        const id = (await show(a, first)).history[0].id;
        await decide(a, act(first, id, "APPROVE")).expect(200);
        assert.deepEqual((await get(u, "/transcript")).terms, []);
        await decide(a, act(first, id, "PUBLISH")).expect(200);
        await decide(a, act(first, id, "PUBLISH")).expect(409);
        assert.equal((await show(doc, first)).final, "D · 60.00 / 100");
        const target =
          "/results/transcript?studentId=" +
          people[0].id +
          "&termId=" +
          ft.termId;
        for (const user of [other, cs])
          await call(user, "get", target).expect(404);
        await call(v, "get", target).expect(403);
        await call(doc, "get", target).expect(200);
        assert.equal(
          (
            await get(
              doc,
              "/advisees?facultyId=" + facultyId + "&termId=" + ft.termId,
            )
          ).length,
          3,
        );
      },
    );
    await t.test(
      "correction preserves the original, requires reason, notifies only the recipient",
      async () => {
        await decide(doc, {
          ...submit(first, 97, 2),
          reason: undefined,
        }).expect(409);
        await publish(first, 97, 2);
        const row = await show(a, first);
        assert.equal(row.history[0].previous, "D · 60.00 / 100");
        assert.equal(row.final, "A+ · 97.00 / 100");
        const report = await courseExport(db, doc.user, math.id);
        const students = await readSheet(report.bytes, 1);
        assert.deepEqual(students[3].slice(10, 12), [97, "A+"]);
        assert.equal(students[3][3], "طالب 1");
        assert.equal(students[3][4], "2026-01-93-00001@hnu.test");
        const notifications = async (s) =>
          (
            await call(
              s,
              "get",
              "/me/teaching-notices?termId=" + ft.termId,
            ).expect(200)
          ).body.data;
        const note = (await notifications(u)).find(
          (r) => r.kind === "CORRECTION",
        );
        assert.ok(note && !note.read);
        assert.ok(!(await notifications(v)).some((r) => r.key === note.key));
        await call(u, "post", "/me/teaching-notices/read")
          .send({ termId: ft.termId, key: note.key })
          .expect(200);
        assert.ok(
          (await notifications(u)).find((r) => r.key === note.key).read,
        );
        await publish(fail, 0);
        assert.equal((await show(doc, fail)).final, "F · 0.00 / 100");
        await publish(one, 60);
        const plan = (data) =>
          call(doc, "post", "/teaching/" + el1.id + "/plan")
            .send(data)
            .expect(200);
        const { itemId } = (
          await plan({
            action: "SAVE",
            revision: 0,
            item: {
              kind: "ASSIGNMENT",
              weight: 100,
              maxScore: 100,
              title: "Written assessment",
              opensAt: new Date(Date.now() - 3600000).toISOString(),
              dueAt: new Date(Date.now() + 3600000).toISOString(),
              closesAt: new Date(Date.now() + 7200000).toISOString(),
            },
          })
        ).body.data;
        await plan({ action: "PUBLISH_ASSIGNMENT", revision: 1, id: itemId });
        const mark = await db.assessmentResult.create({
          data: {
            enrollmentId: both1,
            assessmentId: itemId,
            submittedAt: new Date(),
            score: 79.995,
            gradedBy: doc.user.id,
          },
        });
        const weighted = {
          action: "SUBMIT",
          source: "WEIGHTED",
          version: 0,
          enrollmentId: both1,
        };
        await decide(doc, weighted).expect(400);
        await db.assessmentResult.update({
          where: { id: mark.id },
          data: { releasedAt: new Date() },
        });
        // Releasing coursework cannot choose the final grade.
        await decide(doc, weighted).expect(400);
        assert.equal((await show(doc, both1)).weighted, undefined);
        await plan({ action: "PUBLISH", revision: 2 });
        await decide(doc, weighted).expect(400);
        await decide(doc, {
          ...weighted,
          source: "MANUAL",
          percentage: 101,
        }).expect(400);
        await decide(doc, {
          ...weighted,
          source: "MANUAL",
          percentage: 81,
        }).expect(200);
        const manualRevision = (await show(a, both1)).history[0];
        assert.equal(manualRevision.grade, "B · 81.00 / 100");
        await decide(a, act(both1, manualRevision.id, "APPROVE")).expect(200);
        await decide(root, act(both1, manualRevision.id, "PUBLISH")).expect(
          200,
        );
        await decide(doc, {
          enrollmentId: both2,
          version: 0,
          action: "SUBMIT",
          source: "SPECIAL",
          special: "IC",
          reason: "Makeup exam pending",
        }).expect(200);
        const rev = (await show(a, both2)).history[0].id;
        await decide(a, act(both2, rev, "APPROVE")).expect(200);
        await decide(a, act(both2, rev, "PUBLISH")).expect(200);
        assert.equal((await get(u, "/transcript")).cgpa, null);
        await post(a, "/terms", close).expect(409);
        await publish(both2, 80, 1);
        assert.equal(
          (await get(u, "/transcript")).terms.find(
            (t) => t.season === "SPRING" && t.startYear === 2026,
          ).gpa,
          "3.33",
        );
      },
    );
    await t.test(
      "elective credits are capped by category, project and training checked independently",
      async () => {
        await db.program.update({
          where: { id: programId },
          data: { electiveCredits: 3 },
        });
        await db.programCourse.updateMany({
          where: { programId, courseId: math.courseId },
          data: { mandatory: false, category: "SPECIALIZATION" },
        });
        await db.programCourse.updateMany({
          where: { programId, courseId: math2.courseId },
          data: { category: "UNIVERSITY" },
        });
        const policy = (u, s) => ({
          id: programId,
          reason: "Test curriculum distribution",
          rules: {
            minGpa: 2,
            electives: {
              UNIVERSITY: u,
              GENERAL: 0,
              FACULTY: 0,
              SPECIALIZATION: s,
              TRAINING: 0,
              PROJECT: 0,
            },
          },
        });
        await post(cs, "/rules", policy(3, 0)).expect(404);
        await post(a, "/rules", policy(3, 3)).expect(409);
        await post(a, "/rules", policy(3, 0)).expect(200);
        const grad = (await get(u, "/transcript")).graduation;
        assert.equal(grad.eligible, false);
        assert.equal(grad.earned, 6);
        assert.equal(
          grad.breakdown.find((c) => c.category === "UNIVERSITY").remaining,
          3,
        );
        await post(a, "/rules", policy(0, 3)).expect(200);
        assert.equal((await get(u, "/transcript")).graduation.eligible, true);
      },
    );
    await t.test(
      "reports, closure, frozen attempts and next-term placement",
      async () => {
        await call(cs, "get", "/results/reports/" + ft.id).expect(404);
        assert.equal((await get(u, "/transcript")).graduation.eligible, true);
        assert.equal((await get(w, "/transcript")).graduation.eligible, false);
        const report = await get(a, "/reports/" + ft.id);
        assert.equal(
          report.checks.every((r) => r.count === 0),
          true,
        );
        assert.equal(
          report.seats.reduce((n, r) => n + r.used, 0),
          5,
        );
        assert.ok(report.audit.some((a) => a.action === "result_publish"));
        await post(a, "/terms", close).expect(200);
        await decide(doc, submit(first, 91, 3)).expect(409);
        await assert.rejects(
          db.enrollment.update({
            where: { id: first },
            data: { percentage: 91 },
          }),
        );
        const placement = {
          action: "PLACE",
          id: ft.id,
          nextId: next.id,
          studentIds: people.map((p) => p.id),
        };
        await post(a, "/terms", placement).expect(200);
        await post(a, "/terms", placement).expect(409);
      },
    );
    await t.test(
      "GEN0007 opens only after passing GEN0002, ELC2609 requires both ELC1607 and ELC1609",
      async () => {
        const read = async (s, course) =>
          (
            await call(
              s,
              "get",
              "/me/registration-preview?termId=" + next.termId,
            ).expect(200)
          ).body.data.offerings.find((o) => o.offeringId === course.id);
        assert.equal((await read(u, math2)).eligible, true);
        assert.deepEqual((await read(v, math2)).missingPrerequisites, [
          "GEN0002",
        ]);
        assert.deepEqual((await read(w, embedded)).missingPrerequisites, [
          "ELC1609",
        ]);
        assert.equal((await read(u, embedded)).eligible, true);
        await join(u, math2, next);
      },
    );
  });
  test("Weighted 3.60 GPA, repeated grade, zero, withdrawal and pending outcomes", () => {
    const row = (
      courseId,
      credits,
      points,
      gpaMode = "COUNT",
      status = "COMPLETED",
    ) => ({
      courseId,
      credits: new Prisma.Decimal(credits),
      status,
      band: { points: new Prisma.Decimal(points), passes: points > 0, gpaMode },
    });
    const a = row("a", 3, 4),
      b = row("b", 2, 3);
    const calc = (...enrollments) =>
      summarize([{ enrollments }]).cgpa?.toFixed(2) ?? null;
    assert.equal(
      calc(a, b, row("a", 3, 1), row("w", 2, 0, "PENDING", "WITHDRAWN")),
      "3.60",
    );
    assert.equal(calc(row("a", 3, 0)), "0.00");
    assert.equal(calc(a, row("x", 3, 0, "PENDING")), null);
  });
}
