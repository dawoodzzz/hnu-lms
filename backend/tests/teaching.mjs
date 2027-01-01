import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readSheet } from "read-excel-file/node";
import { strFromU8, unzipSync } from "fflate";

export function teachingTests({ api, db, login }) {
  test("Teaching and assessment lifecycle in a disposable cohort", async (t) => {
    const [doctor, ta, otherTa, student, second, admin, otherAdmin, outsider] =
      await Promise.all(
        [
          "nour",
          "hana.ta",
          "amr.ta",
          "2026-01-03-00001",
          "2026-01-03-00002",
          "admin.eng",
          "admin.cs",
          "2025-01-03-00001",
        ].map(login),
      );
    const original = await db.offering.findFirstOrThrow({
      where: { course: { code: "CSE101" }, state: "OPEN", code: "A" },
      include: {
        facultyTerm: true,
        sections: { include: { meetings: true } },
        enrollments: {
          include: { studentTerm: { include: { student: true } } },
        },
      },
    });
    const course = await db.course.create({
      data: {
        code: "TST777",
        titleEn: "Assessment practice",
        credits: 2,
        lectureHours: 2,
        tutorialHours: 0,
        labHours: 2,
        workshopHours: 0,
      },
    });
    const g = await db.offering.create({
      data: {
        courseId: course.id,
        code: "Z",
        state: "OPEN",
        doctorId: doctor.user.id,
        capacity: 10,
        facultyTermId: original.facultyTermId,
      },
    });
    const ids = [],
      labs = [];
    for (const [i, who] of [student, second].entries()) {
      const e = original.enrollments.find(
        (e) => e.studentTerm.student.userId === who.user.id,
      );
      const section = await db.section.create({
        data: {
          offeringId: g.id,
          groupCode: "Z",
          sectionCode: String(i + 1),
          capacity: 5,
        },
      });
      await db.sectionTa.create({
        data: { sectionId: section.id, taId: [ta, otherTa][i].user.id },
      });
      const meeting = await db.meeting.create({
        data: {
          offeringId: g.id,
          sectionId: section.id,
          kind: "LAB",
          weekday: 3,
          startsAt: new Date("1970-01-01T13:00Z"),
          endsAt: new Date("1970-01-01T15:00Z"),
          room: "T777",
        },
      });
      labs.push(meeting.id);
      const enrolled = await db.enrollment.create({
        data: {
          offeringId: g.id,
          studentTermId: e.studentTermId,
          courseId: course.id,
          status: "ENROLLED",
          sectionId: section.id,
          credits: 2,
          registeredAt: new Date(),
        },
      });
      ids.push(enrolled.id);
    }
    const base = "/teaching/" + g.id;
    const call = (who, method, path) =>
      api[method]("/api/v1" + path).set(
        "Authorization",
        "Bearer " + who.accessToken,
      );
    const read = async (who, path = "") =>
      (await call(who, "get", base + path).expect(200)).body.data;
    const send = (who, path, data) => call(who, "post", base + path).send(data);
    const report = async (actor = doctor) => {
      const response = await call(actor, "get", base + "/export.xlsx")
        .buffer(true)
        .parse((res, done) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => done(null, Buffer.concat(chunks)));
        })
        .expect(200)
        .expect(
          "Content-Disposition",
          /^attachment; filename="?HNU-TST777-Z-Fall-2026\.xlsx"?$/,
        )
        .expect("Cache-Control", /no-store/)
        .expect("Content-Type", /spreadsheetml.sheet/);
      return response.body;
    };
    await t.test(
      "the TA workbook only contains students in assigned sections",
      async () => {
        assert.deepEqual(
          (await readSheet(await report(ta), 1)).slice(3).map((row) => row[0]),
          ["2026-01-03-00001"],
        );
        for (const who of [student, admin])
          await call(who, "get", base + "/export.xlsx").expect(403);
        await call(await login("aly"), "get", base + "/export.xlsx").expect(
          404,
        );
        const bytes = await report();
        assert.equal((await readSheet(bytes, 1)).length, 5);
        assert.match((await readSheet(bytes, 2))[1][0], /No assessments/);
        assert.match(
          (await readSheet(bytes, 3))[1][0],
          /No attendance sessions/,
        );
        assert.equal(
          await db.auditEvent.count({
            where: {
              action: "export_course",
              entityId: g.id,
              actorId: doctor.user.id,
            },
          }),
          1,
        );
      },
    );
    const at = (minutes) =>
      new Date(Date.now() + minutes * 60000).toISOString();
    const work = {
      title: "=1+2 & Field report",
      kind: "PROJECT",
      weight: 40,
      maxScore: 25,
      opensAt: at(-60),
      dueAt: at(-10),
      closesAt: at(60),
    };
    const quiz = {
      ...work,
      title: "Quick check",
      kind: "QUIZ",
      weight: 60,
      maxScore: 10,
      dueAt: at(50),
      timeLimitMin: 10,
      questions: [
        {
          kind: "MULTIPLE_CHOICE",
          choices: ["Two", "Three"],
          prompt: "1+1",
          points: 3,
          answerKey: "Two",
        },
        {
          kind: "TRUE_FALSE",
          prompt: "0 is even",
          points: 2,
          answerKey: "true",
        },
        {
          kind: "SHORT_ANSWER",
          prompt: "Element",
          points: 2,
          answerKey: "Neon",
        },
        { kind: "WRITTEN", prompt: "Explain", points: 3 },
      ],
    };
    let task, exam;
    await t.test(
      "draft ownership, publication, revisions and legacy plan controls",
      async () => {
        await call(outsider, "get", base).expect(404);
        await send(ta, "/plan", { action: "PUBLISH", revision: 0 }).expect(409);
        await send(doctor, "/plan", {
          action: "SAVE",
          item: work,
          revision: 0,
        }).expect(200);
        assert.equal((await read(ta)).items.length, 0);
        await send(doctor, "/plan", {
          action: "SAVE",
          item: { ...quiz, maxScore: 12 },
          revision: 1,
        }).expect(409);
        await send(doctor, "/plan", {
          action: "SAVE",
          item: quiz,
          revision: 0,
        }).expect(409);
        await send(doctor, "/plan", {
          action: "SAVE",
          item: quiz,
          revision: 1,
        }).expect(200);
        assert.equal((await read(student)).items.length, 0);
        await send(doctor, "/plan", { action: "PUBLISH", revision: 2 }).expect(
          200,
        );
        await send(doctor, "/plan", {
          action: "REOPEN",
          revision: 3,
          reason: "Review content",
        }).expect(200);
        await send(doctor, "/plan", { action: "PUBLISH", revision: 4 }).expect(
          200,
        );
        await send(doctor, "/plan", { action: "FREEZE", revision: 5 }).expect(
          200,
        );
        await send(doctor, "/plan", {
          action: "REOPEN",
          revision: 6,
          reason: "Review again",
        }).expect(409);
        const data = await read(student);
        assert.doesNotMatch(JSON.stringify(data), /answerKey|Neon|Explain/);
        task = "/items/" + data.items.find((i) => i.kind === "PROJECT").id;
        exam = "/items/" + data.items.find((i) => i.kind === "QUIZ").id;
      },
    );
    await t.test(
      "file inspection, student isolation, earlier receipts, idempotency, cap, zero and release",
      async () => {
        const key = randomUUID(),
          submit = () =>
            call(student, "post", base + task + "/submit").field({
              requestKey: key,
              version: "0",
            });
        const pdf = Buffer.from(
          "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF",
        );
        await submit()
          .attach("file", Buffer.from("invalid"), "bad.pdf")
          .expect(415);
        const row = (
          await submit().attach("file", pdf, "report.pdf").expect(201)
        ).body.data;
        assert.equal(
          (await submit().attach("file", pdf, "report.pdf").expect(200)).body
            .data.id,
          row.id,
        );
        const path = base + "/submissions/" + row.id + "/file";
        for (const u of [student, ta, doctor])
          assert.deepEqual((await call(u, "get", path).expect(200)).body, pdf);
        for (const u of [second, otherTa, outsider])
          await call(u, "get", path).expect(404);
        await send(student, task + "/submit", {
          requestKey: randomUUID(),
          response: "Lost update",
          version: 0,
        }).expect(409);
        await send(student, task + "/submit", {
          requestKey: randomUUID(),
          response: "Revised",
          version: 1,
        }).expect(201);
        const roster = await read(ta, task + "/roster");
        assert.equal(roster.length, 1);
        assert.equal(roster[0].result.submissions.length, 2);
        assert.doesNotMatch(JSON.stringify(roster), /fileKey|requestKey/);
        const body = {
          enrollmentId: ids[0],
          revision: 2,
          score: 0,
          feedback: "Review the example",
        };
        await send(otherTa, task + "/grade", body).expect(404);
        await send(ta, task + "/grade", { ...body, score: 26 }).expect(409);
        await send(ta, task + "/grade", { ...body, score: -1 }).expect(400);
        const graded = (await send(ta, task + "/grade", body).expect(200)).body
          .data;
        const mine = async () =>
          (await read(student)).items.find((a) => a.kind === "PROJECT").result;
        assert.equal((await mine()).score, null);
        assert.equal((await mine()).feedback, null);
        const scores = await readSheet(await report(), 2);
        assert.deepEqual(
          scores
            .find((r) => r[3] === work.title && r[0] === "2026-01-03-00001")
            .slice(6, 8),
          [0, "Unreleased"],
        );
        const release = { resultId: graded.id, revision: graded.revision };
        await send(otherTa, task + "/release", release).expect(404);
        await send(ta, task + "/release", release).expect(200);
        await send(doctor, task + "/release", release).expect(200);
        assert.equal((await mine()).score, 0);
        await send(student, task + "/submit", {
          requestKey: randomUUID(),
          response: "Edit",
          version: 2,
        }).expect(409);
        const notices = "/me/teaching-notices",
          termId = original.facultyTerm.termId;
        const get = async () =>
          (
            await call(student, "get", notices + "?termId=" + termId).expect(
              200,
            )
          ).body.data;
        const alert = (await get()).find((n) => n.title === work.title);
        assert.equal(alert.kind, "RESULT");
        assert.equal(alert.read, false);
        await call(second, "post", notices + "/read")
          .send({ termId, key: alert.key })
          .expect(404);
        await call(student, "post", notices + "/read")
          .send({ termId, key: alert.key })
          .expect(200);
        assert.equal((await get()).find((n) => n.key === alert.key).read, true);
      },
    );
    await t.test(
      "server quiz clock, restart, compare-and-save, mixed marking and private keys",
      async () => {
        const post = (who, body) => send(who, exam + "/quiz", body);
        const start = async (who) =>
          (await post(who, { action: "START" }).expect(200)).body.data;
        const opened = await start(student);
        assert.equal((await start(student)).deadlineAt, opened.deadlineAt);
        const test = async (who) =>
          (await read(who)).items.find((a) => a.kind === "QUIZ");
        const questions = (await test(student)).questions;
        assert.equal(questions.length, 4);
        const answers = questions.map((q, i) => ({
          questionId: q.id,
          response: ["Two", "true", "NEON", "example"][i],
        }));
        const data = { action: "SAVE", answers, revision: 0 };
        await post(student, data).expect(200);
        await post(student, data).expect(409);
        assert.equal((await test(student)).result.answers.length, 4);
        await post(student, { ...data, action: "SUBMIT", revision: 1 }).expect(
          200,
        );
        await post(student, {
          ...data,
          answers: [],
          action: "SUBMIT",
          revision: 1,
        }).expect(200);
        const row = (await read(ta, exam + "/roster"))[0].result;
        assert.equal(row.score, null);
        assert.equal(
          row.answers.reduce((n, a) => n + (a.awarded ?? 0), 0),
          7,
        );
        const marks = questions.map((q) => ({
          questionId: q.id,
          awarded: q.points,
        }));
        const grade = (
          await send(ta, exam + "/grade", {
            enrollmentId: ids[0],
            revision: row.revision,
            marks,
          }).expect(200)
        ).body.data;
        await send(doctor, exam + "/release", {
          resultId: row.id,
          revision: grade.revision,
        }).expect(200);
        assert.equal((await test(student)).result.score, 10);
        assert.doesNotMatch(
          JSON.stringify((await test(student)).questions),
          /answerKey/,
        );
        const expired = await start(second);
        await db.assessmentResult.update({
          where: { id: expired.id },
          data: { startedAt: new Date(at(-11)), deadlineAt: new Date(at(-1)) },
        });
        const { expireQuizzes } =
          await import("../dist/modules/teaching/quiz.js");
        await Promise.all([expireQuizzes(db), expireQuizzes(db)]);
        assert.ok((await test(second)).result.submittedAt);
        await post(second, data).expect(200);
        assert.ok(
          (await test(second)).result.answers.every((a) => !a.response),
        );
        assert.equal(
          await db.auditEvent.count({
            where: { action: "expire_quiz", entityId: expired.id },
          }),
          1,
        );
      },
    );
    await t.test(
      "bulk attendance is atomic, idempotent and corrections are audited by section",
      async () => {
        const body = {
          meetingId: labs[0],
          heldOn: "2026-09-23",
          rows: [{ enrollmentId: ids[0], mark: "PRESENT", previous: null }],
        };
        const mark = (who, b) => send(who, "/attendance", b);
        await mark(otherTa, body).expect(404);
        await mark(ta, {
          ...body,
          rows: [...body.rows, { ...body.rows[0], enrollmentId: ids[1] }],
        }).expect(404);
        assert.equal((await read(student, "/attendance")).rows.length, 0);
        await mark(ta, body).expect(200);
        await mark(ta, body).expect(200);
        const update = {
          ...body,
          rows: [{ ...body.rows[0], previous: "PRESENT", mark: "LATE" }],
        };
        await mark(doctor, update).expect(409);
        await mark(doctor, {
          ...update,
          reason: "Verified arrival time",
        }).expect(200);
        assert.equal((await read(student, "/attendance")).rows[0].mark, "LATE");
        assert.equal((await read(admin, "/attendance")).changes.length, 1);
        assert.equal((await read(otherTa, "/attendance")).rows.length, 0);
        await call(otherAdmin, "get", base + "/attendance").expect(404);
      },
    );
    await t.test(
      "Excel preserves numeric zero, raw scores, section boundaries and corrected attendance",
      async () => {
        const bytes = await report();
        const [students, grades, days] = await Promise.all(
          [1, 2, 3].map((i) => readSheet(bytes, i)),
        );
        assert.match(students[0][0], /TST777.*Group Z/);
        assert.deepEqual(
          students.slice(3).map((r) => r[0]),
          ["2026-01-03-00001", "2026-01-03-00002"],
        );
        assert.deepEqual(students[3].slice(7), [1, 0, 2, null, null, 1, 0, 0]);
        assert.deepEqual(students[4].slice(7), [0, 0, 1, null, null, 0, 0, 0]);
        const projects = grades.filter((r) => r[3] === work.title);
        assert.deepEqual(projects[0].slice(5, 8), [25, 0, "Released"]);
        assert.equal(projects[1][6], null);
        assert.match(days[2][8], /2026-09-23.*\nLab.*Sec 1/);
        assert.deepEqual(days[3].slice(3), [0, 1, 0, 0, 1, "Late"]);
        assert.deepEqual(days[4].slice(3), [0, 0, 0, 0, 0, "N/A"]);
        const files = unzipSync(bytes);
        assert.match(
          strFromU8(files["xl/worksheets/sheet1.xml"]),
          /autoFilter ref="A3:O5"/,
        );
        const xml = Object.values(files)
          .map((part) => strFromU8(part))
          .join("");
        assert.doesNotMatch(
          xml,
          /Review the example|Verified arrival time|Revised|<f>/,
        );
      },
    );
    await t.test("Campus QR, live sessions and manual fallback", async (t) => {
      const today = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Africa/Cairo",
      }).format(new Date());
      const weekday = new Date(today).getUTCDay() || 7;
      const lecture = await db.meeting.create({
        data: {
          offeringId: g.id,
          kind: "LECTURE",
          weekday,
          startsAt: new Date("1970-01-01T08:00Z"),
          endsAt: new Date("1970-01-01T09:00Z"),
          room: "Smart classroom",
        },
      });
      const session = "/attendance/session",
        qr = "/attendance/qr",
        check = "/attendance/check-in";
      const day = { meetingId: lecture.id, heldOn: today };
      const open = {
        ...day,
        revision: 0,
        action: "SMART",
        minutes: 8,
        lateAfter: 3,
      };
      const run = async (who, path, body, status = 200) =>
        (await send(who, path, body).expect(status)).body.data;
      const campus = {
        latitude: 29.87052,
        longitude: 31.31688,
        accuracy: 9,
        timestamp: Date.now(),
      };
      const register = async (who) => await read(who, "/attendance");
      await t.test(
        "only assigned staff can start a scheduled session or display codes",
        async () => {
          await run(student, session, open, 403);
          await run(admin, session, open, 403);
          await run(ta, session, open, 404);
          await run(
            doctor,
            session,
            {
              ...open,
              heldOn: new Date(+new Date(today) - 7 * 86400000)
                .toISOString()
                .slice(0, 10),
            },
            409,
          );
          await run(doctor, session, { ...open, lateAfter: 8 }, 409);
        },
      );
      const first = await run(doctor, session, open);
      const ident = { sessionId: first.id };
      const getQR = () => run(doctor, qr, ident);
      await run(doctor, session, open, 409);
      await run(student, qr, ident, 403);
      await run(ta, qr, ident, 404);
      const code = await getQR();
      assert.match(code.image, /^data:image\/png/);
      assert.ok(
        code.expiresAt > code.serverTime &&
          code.expiresAt - code.serverTime <= 15000,
      );
      const scan = { ...ident, position: campus, token: code.token };
      await t.test(
        "an unverified attempt never marks absent or stores a location",
        async () => {
          await run(outsider, check, scan, 404);
          await run(ta, check, scan, 403);
          await run(student, check, { ...scan, token: "invalid" }, 409);
          await run(student, check, { ...scan, enrollmentId: ids[1] }, 400);
          await run(
            student,
            check,
            { ...scan, position: { ...campus, accuracy: -1 } },
            400,
          );
          for (const [decision, extra] of [
            ["OUTSIDE", { latitude: 30.03 }],
            ["UNCERTAIN", { accuracy: 400 }],
            ["STALE", { timestamp: Date.now() - 61000 }],
            ["UNCERTAIN", { latitude: 29.8713809, longitude: 31.3182467 }],
          ]) {
            const out = await run(student, check, {
              ...scan,
              position: { ...campus, ...extra },
            });
            assert.equal(out.decision, decision);
            assert.equal(out.mark, null);
          }
          await run(student, check, { ...ident, unavailable: "NO_CAMERA" });
          await run(student, check, {
            ...ident,
            token: scan.token,
            unavailable: "NO_LOCATION",
          });
          assert.equal(
            (await register(student)).rows.filter(
              (x) => x.meetingId === lecture.id,
            ).length,
            0,
          );
          const summary = (await register(doctor)).sessions.find(
            (s) => s.id === first.id,
          );
          assert.equal(summary.checks[0].decision, "NO_LOCATION");
          assert.equal(
            (await register(second)).sessions.find((s) => s.id === first.id)
              .checks.length,
            0,
          );
          assert(!JSON.stringify(summary).includes("latitude"));
          assert(!JSON.stringify(await register(student)).includes(code.token));
        },
      );
      await t.test(
        "rotated codes expire, a valid code serves the roster, retries keep one mark",
        async () => {
          const now = Date.now();
          await db.attendanceSession.update({
            where: { id: first.id },
            data: {
              openedAt: new Date(now - 22000),
              lateAt: new Date(now - 2000),
            },
          });
          await run(student, check, scan, 409);
          const fresh = { ...scan, token: (await getQR()).token };
          const outcomes = await Promise.all(
            [student, student, second].map((w) => run(w, check, fresh)),
          );
          assert.ok(outcomes.every((o) => o.mark === "LATE"));
          assert.equal(outcomes[0].at, outcomes[1].at);
          assert.equal(
            await db.attendance.count({ where: { meetingId: lecture.id } }),
            2,
          );
          assert.equal(
            (await register(student)).rows.filter(
              (r) => r.meetingId === lecture.id,
            ).length,
            1,
          );
          const correction = {
            ...day,
            revision: 1,
            rows: [{ enrollmentId: ids[0], previous: "LATE", mark: "EXCUSED" }],
            reason: "Verified illness",
          };
          await run(doctor, "/attendance", correction);
          await run(doctor, "/attendance", correction, 409);
          assert.equal((await run(student, check, fresh)).mark, "EXCUSED");
        },
      );
      await t.test(
        "end, manual fallback and skipped day preserve history and filter totals",
        async () => {
          const end = await run(doctor, session, {
            ...day,
            revision: 2,
            action: "END",
          });
          await run(doctor, qr, ident, 409);
          const manual = await run(doctor, session, {
            ...day,
            revision: end.revision,
            action: "MANUAL",
          });
          assert.equal(
            (await register(doctor)).rows.filter(
              (x) => x.meetingId === lecture.id,
            ).length,
            2,
          );
          const skip = {
            ...day,
            action: "SKIPPED",
            revision: manual.revision,
            confirm: false,
          };
          await run(doctor, session, skip, 409);
          const skipped = await run(doctor, session, {
            ...skip,
            confirm: true,
          });
          assert(
            !(await readSheet(await report(), 3))[2].some((h) =>
              h?.includes("Lecture"),
            ),
          );
          for (const who of [student, doctor, admin])
            assert(
              !(await register(who)).rows.some(
                (r) => r.meetingId === lecture.id,
              ),
            );
          await run(student, check, scan, 409);
          await run(
            doctor,
            "/attendance",
            {
              ...day,
              rows: [{ enrollmentId: ids[0], mark: "PRESENT", previous: null }],
            },
            409,
          );
          assert.equal(
            await db.attendance.count({ where: { meetingId: lecture.id } }),
            2,
          );
          await run(doctor, session, {
            ...day,
            revision: skipped.revision,
            action: "MANUAL",
          });
          assert.equal(
            (await register(student)).rows.find(
              (r) => r.meetingId === lecture.id,
            ).mark,
            "EXCUSED",
          );
        },
      );
      await t.test(
        "TA section scope, closed windows, cross-section scans and on-time arrival",
        async () => {
          const lab = await db.meeting.create({
            data: {
              offeringId: g.id,
              sectionId: (
                await db.meeting.findUnique({ where: { id: labs[0] } })
              ).sectionId,
              kind: "LAB",
              weekday,
              startsAt: new Date("1970-01-01T16:00Z"),
              endsAt: new Date("1970-01-01T17:00Z"),
              room: "QR lab",
            },
          });
          const meetingId = lab.id;
          const { id } = await run(ta, session, { ...open, meetingId });
          const sessionId = id;
          const token = (await run(ta, qr, { sessionId })).token;
          await run(second, check, { sessionId, token, position: campus }, 404);
          await run(otherTa, qr, { sessionId }, 404);
          const originalSession = await db.attendanceSession.findUniqueOrThrow({
            where: { id },
          });
          await db.attendanceSession.update({
            where: { id },
            data: {
              openedAt: new Date(Date.now() - 180000),
              lateAt: null,
              closesAt: new Date(Date.now() - 1000),
            },
          });
          await run(
            student,
            check,
            { sessionId, token, position: campus },
            409,
          );
          await run(ta, qr, { sessionId }, 409);
          await db.attendanceSession.update({
            where: { id },
            data: {
              openedAt: originalSession.openedAt,
              lateAt: originalSession.lateAt,
              closesAt: originalSession.closesAt,
            },
          });
          await run(ta, session, {
            ...day,
            meetingId,
            revision: 1,
            action: "END",
          });
          await run(
            student,
            check,
            { sessionId, token, position: campus },
            409,
          );
          await run(ta, session, {
            ...open,
            meetingId,
            revision: 2,
            lateAfter: null,
          });
          await run(
            student,
            check,
            { sessionId, token, position: campus },
            409,
          );
          const fresh = (await run(ta, qr, { sessionId })).token;
          await db.enrollment.update({
            where: { id: ids[0] },
            data: { status: "DROPPED" },
          });
          try {
            await run(
              student,
              check,
              { sessionId, token: fresh, position: campus },
              404,
            );
          } finally {
            await db.enrollment.update({
              where: { id: ids[0] },
              data: { status: "ENROLLED" },
            });
          }
          assert.equal(
            (
              await run(student, check, {
                sessionId,
                token: fresh,
                position: campus,
              })
            ).mark,
            "PRESENT",
          );
        },
      );
    });
    await t.test(
      "excused and unmarked classes do not count against attendance",
      async () => {
        const today = new Intl.DateTimeFormat("sv-SE", {
          timeZone: "Africa/Cairo",
        }).format(new Date());
        const days = ["2026-09-30", "2026-10-07", "2026-10-14"].filter(
          (d) => d !== today,
        );
        for (const [i, mark] of ["ABSENT", "EXCUSED"].entries()) {
          await send(doctor, "/attendance", {
            meetingId: labs[1],
            heldOn: days[i],
            rows: [{ enrollmentId: ids[1], mark, previous: null }],
          }).expect(200);
        }
        const rows = await readSheet(await report(), 3);
        const second = rows[4];
        assert.equal(second[6], 1);
        assert.equal(second[7], second[3] + second[4]);
        assert.equal(
          second[rows[2].findIndex((h) => h.startsWith(days[0]))],
          "Absent",
        );
        assert.equal(
          second[rows[2].findIndex((h) => h.startsWith(days[1]))],
          "Excused",
        );
      },
    );
    await t.test(
      "discussion locks, moderation and feed membership",
      async () => {
        const talk = (a, b) => send(a, "/discussions", b);
        const { id } = (
          await talk(doctor, {
            action: "OPEN",
            title: "Review",
            body: "What did you learn?",
          }).expect(200)
        ).body.data;
        const reply = { action: "REPLY", parentId: id, body: "Example reply" };
        await talk(outsider, reply).expect(404);
        const child = (await talk(student, reply).expect(200)).body.data;
        await talk(doctor, { action: "LOCK", postId: id }).expect(200);
        await talk(ta, reply).expect(409);
        await talk(doctor, {
          action: "HIDE",
          postId: child.id,
          reason: "Off topic",
        }).expect(200);
        const rows = (
          await call(student, "get", "/offerings/" + g.id + "/posts").expect(
            200,
          )
        ).body.data.posts;
        assert.equal(rows.length, 1);
        assert.equal(rows[0].locked, true);
      },
    );
    await t.test(
      "TA publishes only within assigned sections and raw scores stay private until publication",
      async () => {
        const [one, two] = await Promise.all(
          labs.map(
            async (id) =>
              (await db.meeting.findUniqueOrThrow({ where: { id } })).sectionId,
          ),
        );
        const plan = async (who, body, status = 200) =>
          (
            await send(who, "/plan", {
              revision: (await read(who)).revision,
              ...body,
            }).expect(status)
          ).body.data;
        const draft = { title: "In class quiz", kind: "QUIZ", maxScore: 12 };
        await plan(ta, { action: "SAVE", item: draft }, 409);
        await plan(
          ta,
          { action: "SAVE", item: { ...draft, sectionId: two } },
          404,
        );
        const { itemId: id } = await plan(ta, {
          action: "SAVE",
          item: { ...draft, sectionId: one },
        });
        await plan(otherTa, {
          action: "SAVE",
          item: { ...draft, sectionId: two },
        });
        await plan(otherTa, { action: "PUBLISH_ITEM", id }, 409);
        assert.equal(
          (await read(student)).items.some((a) => a.id === id),
          false,
        );
        await plan(ta, { action: "PUBLISH_ITEM", id });
        const path = "/items/" + id;
        const mine = async (who) =>
          (await read(who)).items.find((a) => a.id === id);
        assert.equal(await mine(second), undefined);
        assert.equal(await mine(otherTa), undefined);
        await call(otherTa, "get", base + path + "/roster").expect(404);
        assert.deepEqual(
          (await read(doctor, path + "/roster")).map((e) => e.id),
          [ids[0]],
        );
        const score = { score: 8.5, enrollmentId: ids[0], revision: 0 };
        await send(doctor, path + "/grade", {
          ...score,
          enrollmentId: ids[1],
        }).expect(404);
        const mark = (await send(ta, path + "/grade", score).expect(200)).body
          .data;
        assert.equal((await mine(student)).result.score, null);
        const book = await read(ta, "/gradebook");
        assert.equal(book.students.length, 1);
        assert.equal(
          book.students[0].grades.find((g) => g.id === id).score,
          8.5,
        );
        assert.equal(
          book.students[0].grades.find((g) => g.id === id).released,
          false,
        );
        assert.equal(
          (await read(otherTa, "/gradebook")).items.some((g) => g.id === id),
          false,
        );
        await call(student, "get", base + "/gradebook").expect(403);
        const publish = { resultId: mark.id, revision: mark.revision };
        await send(otherTa, path + "/release", publish).expect(404);
        await send(ta, path + "/release", publish).expect(200);
        assert.equal((await mine(student)).result.score, 8.5);
        await plan(ta, { action: "UNPUBLISH_ITEM", id }, 409);
        const task = (
          await plan(ta, {
            action: "SAVE",
            item: {
              ...work,
              kind: "ASSIGNMENT",
              title: "Lab worksheet",
              sectionId: one,
            },
          })
        ).itemId;
        await plan(ta, { action: "PUBLISH_ITEM", id: task });
        await send(second, "/items/" + task + "/submit", {
          version: 0,
          requestKey: randomUUID(),
          response: "x",
        }).expect(404);
        const notice = async (who) =>
          (
            await call(
              who,
              "get",
              "/me/teaching-notices?termId=" + original.facultyTerm.termId,
            ).expect(200)
          ).body.data.some((n) => n.taskId === task);
        assert.ok(await notice(student));
        assert.equal(await notice(second), false);
        const posts = "/offerings/" + g.id + "/posts";
        const post = {
          kind: "MATERIAL",
          title: "Section notes",
          body: "Notes",
          weekNumber: 1,
        };
        await call(ta, "post", posts)
          .send({ ...post, sectionId: two })
          .expect(404);
        const m = (
          await call(ta, "post", posts)
            .send({ ...post, sectionId: one })
            .expect(201)
        ).body.data;
        const topic = (
          await send(ta, "/discussions", {
            action: "OPEN",
            title: "Lab",
            body: "Section only",
            sectionId: one,
          }).expect(200)
        ).body.data;
        await send(second, "/discussions", {
          action: "REPLY",
          parentId: topic.id,
          body: "x",
        }).expect(404);
        for (const who of [student, second, doctor, otherTa]) {
          const seen = (
            await call(who, "get", posts).expect(200)
          ).body.data.posts.map((p) => p.id);
          assert.equal(seen.includes(m.id), who === student || who === doctor);
          assert.equal(
            seen.includes(topic.id),
            who === student || who === doctor,
          );
        }
      },
    );
    await t.test(
      "bulk releases are explicit and atomic across revisions and section boundaries",
      async () => {
        const item = {
          title: "Homework on paper",
          kind: "ASSIGNMENT",
          maxScore: 8,
        };
        const { itemId: id, gradingRevision: revision } = (
          await send(doctor, "/plan", {
            action: "SAVE",
            item,
            revision: (await read(doctor)).revision,
          }).expect(200)
        ).body.data;
        await send(doctor, "/plan", {
          action: "PUBLISH_ITEM",
          id,
          revision,
        }).expect(200);
        const path = "/items/" + id;
        const rows = [];
        for (const [i, enrollmentId] of ids.entries()) {
          const mark = (
            await send(doctor, path + "/grade", {
              enrollmentId,
              revision: 0,
              score: i * 7,
            }).expect(200)
          ).body.data;
          rows.push({ resultId: mark.id, revision: mark.revision });
        }
        const pub = (actor, marks) =>
          send(actor, path + "/publish-grades", { rows: marks });
        await pub(ta, rows).expect(409);
        await pub(doctor, [rows[0], { ...rows[1], revision: 0 }]).expect(409);
        const score = async (who) =>
          (await read(who)).items.find((a) => a.id === id).result.score;
        assert.equal(await score(student), null);
        assert.equal(await score(second), null);
        await pub(doctor, rows).expect(200);
        assert.equal(await score(student), 0);
        assert.equal(await score(second), 7);
      },
    );
    await t.test(
      "Publish one activity, collect work and add other activities independently",
      async () => {
        const unit = await db.course.create({
          data: {
            code: "TST778",
            titleEn: "Independent coursework",
            credits: 2,
            lectureHours: 2,
            tutorialHours: 0,
            labHours: 0,
            workshopHours: 0,
          },
        });
        const group = await db.offering.create({
          data: {
            courseId: unit.id,
            code: "B",
            state: "OPEN",
            doctorId: doctor.user.id,
            capacity: 5,
            facultyTermId: original.facultyTermId,
          },
        });
        const section = await db.section.create({
          data: {
            offeringId: group.id,
            groupCode: "B",
            sectionCode: "1",
            capacity: 5,
          },
        });
        const enrollment = await db.enrollment.create({
          data: {
            offeringId: group.id,
            courseId: unit.id,
            sectionId: section.id,
            credits: 2,
            studentTermId: original.enrollments.find(
              (e) => e.studentTerm.student.userId === student.user.id,
            ).studentTermId,
            status: "ENROLLED",
            registeredAt: new Date(),
          },
        });
        const path = "/teaching/" + group.id;
        const plan = (data, status = 200, who = doctor) =>
          call(who, "post", path + "/plan")
            .send(data)
            .expect(status);
        const view = async (who) =>
          (await call(who, "get", path).expect(200)).body.data;
        const assignment = {
          ...work,
          title: "Independent assignment",
          kind: "ASSIGNMENT",
          weight: 10,
          dueAt: at(45),
        };
        const attendance = {
          title: "Private attendance",
          weight: 1,
          maxScore: 1,
          kind: "ATTENDANCE",
        };
        const hidden = (
          await plan({ action: "SAVE", item: attendance, revision: 0 })
        ).body.data.itemId;
        const id = (
          await plan({ action: "SAVE", item: assignment, revision: 1 })
        ).body.data.itemId;
        const itemPath = path + "/items/" + id;
        const show = { action: "PUBLISH_ASSIGNMENT", id, revision: 2 };
        const hide = { ...show, action: "UNPUBLISH_ASSIGNMENT", revision: 3 };
        assert.equal((await view(student)).items.length, 0);
        await plan(show, 403, student);
        await plan(show, 404, ta);
        await plan(show, 404, await login("aly"));
        await plan({ ...show, id: hidden }, 409);
        await plan({ ...show, revision: 1 }, 409);

        await plan(show);
        await call(second, "get", path).expect(404);
        assert.deepEqual(
          (await view(student)).items.map((a) => a.id),
          [id],
        );
        await plan(hide);
        assert.equal((await view(student)).items.length, 0);
        await plan({ ...show, revision: 4 });
        const published = (await view(student)).items[0].publishedAt;
        assert.ok(published);
        const notices = "/me/teaching-notices";
        const termId = original.facultyTerm.termId;
        const alert = async () =>
          (
            await call(student, "get", notices + "?termId=" + termId).expect(
              200,
            )
          ).body.data.find((n) => n.taskId === id);
        await call(student, "post", notices + "/read")
          .send({ termId, key: (await alert()).key })
          .expect(200);
        const extra = (
          await plan({
            action: "SAVE",
            revision: 5,
            item: { ...assignment, weight: 91, title: "Extra draft" },
          })
        ).body.data.itemId;

        assert.equal((await alert()).read, true);
        assert.equal((await view(student)).items.length, 1);
        await call(student, "post", itemPath + "/submit")
          .send({ requestKey: randomUUID(), version: 0, response: "My work" })
          .expect(201);
        await plan({ ...hide, revision: 6 }, 409);
        await plan(
          { action: "SAVE", item: { ...assignment, id }, revision: 6 },
          409,
        );
        await plan({ action: "REMOVE", id, revision: 6 }, 409);
        const grade = (
          await call(doctor, "post", itemPath + "/grade")
            .send({ enrollmentId: enrollment.id, revision: 1, score: 20 })
            .expect(200)
        ).body.data;
        await call(doctor, "post", itemPath + "/release")
          .send({ resultId: grade.id, revision: grade.revision })
          .expect(200);
        assert.equal((await view(doctor)).state, "DRAFT");
        await plan({ action: "REMOVE", id: extra, revision: 6 });

        await plan({
          action: "SAVE",
          item: { title: "Final", kind: "EXAM", maxScore: 89, weight: 89 },
          revision: 7,
        });
        await plan({ action: "PUBLISH", revision: 8 });
        const final = await view(student);
        assert.equal(final.state, "PUBLISHED");
        assert.equal(final.items.length, 3);
        const retained = final.items.find((a) => a.id === id);
        assert.equal(retained.publishedAt, published);
        assert.equal(retained.result.score, 20);
        assert.equal(retained.result.response, "My work");
        await plan({ action: "REOPEN", revision: 9, reason: "Review" }, 409);
      },
    );
  });
}
