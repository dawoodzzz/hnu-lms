import { randomUUID } from "node:crypto";

import { test } from "node:test";
import assert from "node:assert/strict";

export function requestTests({ db, api, login }) {
  test("Course registration requests and admin-only decisions", async (t) => {
    const [student, other, eng, cs, root, doctor, ta] = await Promise.all(
      [
        "2026-01-03-00002",
        "2026-01-03-00003",
        "admin.eng",
        "admin.cs",
        "superadmin",
        "nour",
        "hana.ta",
      ].map(login),
    );
    const call = (s, method, path) =>
      api[method]("/api/v1" + path).set(
        "Authorization",
        "Bearer " + s.accessToken,
      );
    const get = async (s, path) =>
      (await call(s, "get", path).expect(200)).body.data;
    const list = "/admin/registration-requests";
    const post = "/me/registration-requests";
    const send = (s, offeringId, extra = {}) =>
      call(s, "post", post).send({ termId, offeringId, ...extra });
    const decide = (s, id, decision = "APPROVE", note) =>
      call(s, "post", list + "/" + id + "/decision").send({ decision, note });
    const termId = (await get(student, "/me/terms")).find(
      (t) => t.startYear === 2026 && t.season === "FALL",
    ).id;
    const filter = "?termId=" + termId;
    const preview = async (s) => get(s, "/me/registration-preview" + filter);
    const term = await db.studentTerm.findFirstOrThrow({
      where: { termId, studentId: student.user.student.id },
    });
    const policy = (values) =>
      db.facultyTerm.update({
        where: { id: term.facultyTermId },
        data: values,
      });
    const day = (n) => new Date(Date.now() + 86400000 * n);
    await policy({
      registerFrom: day(-10),
      registerUntil: day(-8),
      addDropFrom: day(-7),
      addDropUntil: day(-6),
      lateUntil: null,
      withdrawUntil: day(6),
      entrantLimit: 18,
    });
    const offerings = (await preview(student)).offerings;
    const group = (code) =>
      offerings.find((row) => row.course.code === code).offeringId;
    const english = group("ENG101"),
      mechanics = group("MEC101");
    const open = () =>
      policy({
        registerFrom: day(-1),
        registerUntil: day(1),
        addDropFrom: day(2),
        addDropUntil: day(4),
        lateUntil: null,
      });
    let first;
    await t.test(
      "only the student can submit for their own term, and eligibility is mandatory",
      async () => {
        await send(student, english).expect(409);
        await open();
        await send(eng, english).expect(403);
        await send(student, english, {
          studentId: other.user.student.id,
        }).expect(400);
        await send(student, english, { status: "ENROLLED" }).expect(400);
        await send(student, group("CSE102")).expect(409);
        await send(student, group("MATH101")).expect(409);
        const result = await Promise.all([
          send(student, english),
          send(student, english),
        ]);
        assert.deepEqual(result.map((r) => r.status).sort(), [201, 409]);
        first = result.find((r) => r.status === 201).body.data;
        assert.equal(first.status, "PENDING_REVIEW");
        assert.equal(first.registeredAt, null);
        assert.equal(first.sectionId, null);
      },
    );
    await t.test(
      "a pending request grants no access, seat, credit or timetable entry",
      async () => {
        const p = await preview(student);
        const pending = p.offerings.find((o) => o.offeringId === english);
        assert.equal(p.enrolledCredits, 6);
        assert.equal(
          pending.availableSeats,
          offerings.find((o) => o.offeringId === english).availableSeats,
        );
        assert.ok(pending.reasons.some((r) => r.code === "PENDING_REVIEW"));
        for (const path of ["/me/schedule", "/offerings"]) {
          const rows = await get(student, path + filter);
          assert.ok(
            !rows.some((row) => (row.offeringId ?? row.id) === english),
          );
        }
        await call(student, "get", "/offerings/" + english + "/posts").expect(
          404,
        );
        assert.ok(
          !(await get(other, "/me/enrollments" + filter)).some(
            (row) => row.id === first.id,
          ),
        );
      },
    );
    await t.test(
      "only home faculty administrators and super admins review, including shared courses",
      async () => {
        for (const actor of [student, other, ta, doctor]) {
          await call(actor, "get", list).expect(403);
          await decide(actor, first.id).expect(403);
        }
        assert.ok(
          !(await get(doctor, "/advising/requests")).some(
            (r) => r.id === first.id,
          ),
        );
        assert.ok((await get(eng, list)).some((r) => r.id === first.id));
        assert.ok((await get(root, list)).some((r) => r.id === first.id));
        assert.ok(!(await get(cs, list)).some((r) => r.id === first.id));
          const homePending = (await get(eng, "/security")).pending;
          const hostPending = (await get(cs, "/security")).pending;
          assert.ok(homePending > 0);
        await call(cs, "get", list + "?facultyId=" + eng.user.facultyId).expect(
          403,
        );
        await decide(cs, first.id).expect(404);
        await decide(eng, first.id, "REJECT", " ").expect(400);
        await decide(
          eng,
          first.id,
          "REJECT",
          "Contact the faculty office.",
        ).expect(200);
        await decide(root, first.id).expect(409);
          assert.equal((await get(eng, "/security")).pending,homePending-1);
          assert.equal((await get(cs, "/security")).pending,hostPending);
        const denied = (await get(student, "/me/enrollments" + filter)).find(
          (r) => r.id === first.id,
        );
        assert.equal(denied.status, "REJECTED");
        assert.equal(denied.decisionNote, "Contact the faculty office.");
        assert.ok(denied.reviewedAt);
        assert.ok(
          (await get(eng, list + "?status=REJECTED")).some(
            (r) => r.id === first.id,
          ),
        );
      },
    );
    await t.test(
      "resubmission rechecks credit limits at approval and records one final decision",
      async () => {
        const { id } = (await send(student, english).expect(201)).body.data;
        assert.notEqual(id, first.id);
        await policy({ entrantLimit: 7 });
        await decide(eng, id).expect(409);
        await policy({ entrantLimit: 18 });
        const results = await Promise.all([decide(root, id), decide(eng, id)]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const record = await db.enrollment.findUniqueOrThrow({ where: { id } });
        assert.ok([root.user.id, eng.user.id].includes(record.reviewedBy));
        assert.ok(record.registeredAt && record.reviewedAt);
        assert.equal(record.status, "ENROLLED");
        assert.equal((await preview(student)).enrolledCredits, 8);
        assert.ok(
          (await get(student, "/me/schedule" + filter)).some(
            (r) => r.offeringId === english,
          ),
        );
        assert.ok(
          (await get(eng, list + "?status=ENROLLED")).some((r) => r.id === id),
        );
        assert.equal(
          await db.auditEvent.count({
            where: { entityId: id, action: "approve_registration" },
          }),
          1,
        );
      },
    );
    await t.test(
      "manual registration lists eligible shared groups for home administrators only",
      async () => {
        const ot = await db.studentTerm.findFirstOrThrow({
          where: { studentId: other.user.student.id, termId },
        });
        const path =
          "/admin/academic/registration-options?facultyId=" +
          eng.user.facultyId +
          "&studentTermId=" +
          ot.id;
        await call(cs, "get", path).expect(403);
        await call(doctor, "get", path).expect(403);
        const choices = await get(eng, path);
        assert.ok(
          choices.offerings.some((o) => o.offeringId === english && o.eligible),
        );
        assert.ok(
          !choices.offerings.some(
            (o) => o.course.code === "CSE102" && o.eligible,
          ),
        );
        const manual = (s) =>
          call(
            s,
            "post",
            "/admin/academic/enroll?facultyId=" + s.user.facultyId,
          ).send({
            studentTermId: ot.id,
            offeringId: english,
          });
        await manual(cs).expect(404);
        const added = (await manual(eng).expect(200)).body.data;
        assert.equal(
          (await db.enrollment.findUniqueOrThrow({ where: { id: added.id } }))
            .status,
          "ENROLLED",
        );
        assert.equal(
          await db.auditEvent.count({
            where: {
              actorId: eng.user.id,
              entityId: added.id,
              action: "manual_enrollment",
            },
          }),
          1,
        );
        assert.ok(!(await get(eng, list)).some((r) => r.id === added.id));
      },
    );
    await t.test(
      "late reasons, manual booking and approval compete safely for the final seat",
      async () => {
        await policy({
          registerFrom: day(-8),
          registerUntil: day(-4),
          lateUntil: day(1),
        });
        await send(student, mechanics).expect(409);
        const { id } = (
          await send(student, mechanics, {
            reason: "Registration was delayed",
          }).expect(201)
        ).body.data;
        await open();
        const occupied = await db.enrollment.count({
          where: { offeringId: mechanics, status: "ENROLLED" },
        });
        await db.offering.update({
          where: { id: mechanics },
          data: { capacity: occupied + 1 },
        });
        const ot = await db.studentTerm.findFirstOrThrow({
          where: { studentId: other.user.student.id, termId },
        });
        const manual = (st) =>
          call(
            eng,
            "post",
            "/admin/academic/enroll?facultyId=" + eng.user.facultyId,
          ).send({
            studentTermId: st.id,
            offeringId: mechanics,
          });
        await manual(term).expect(409);
        const results = await Promise.all([decide(eng, id), manual(ot)]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        assert.equal(
          await db.enrollment.count({
            where: { offeringId: mechanics, status: "ENROLLED" },
          }),
          occupied + 1,
        );
        if (results[0].status === 409)
          await decide(root, id, "REJECT", "Last seat filled.").expect(200);
      },
    );

    await t.test(
      "change reviews retain access until approval, enforce scope, deadlines, history and safe retries",
      async () => {
        const current = await db.enrollment.findFirstOrThrow({
          where: {
            studentTermId: term.id,
            offeringId: english,
            status: "ENROLLED",
          },
        });
        const id = current.id;
        const request = (who, kind, key = randomUUID()) =>
          call(who, "post", post + "/" + id + "/changes").send({
            kind,
            reason: "Change in circumstances",
            requestKey: key,
          });
        const decideChange = (
          who,
          change,
          decision = "APPROVE",
          note = "Reviewed by the faculty",
        ) =>
          call(who, "post", list + "/" + change + "/change-decision").send({
            decision,
            note,
          });
        await request(student, "DROP").expect(409);
        await policy({
          registerFrom: day(-6),
          registerUntil: day(-4),
          addDropFrom: day(-2),
          addDropUntil: day(2),
        });
        await request(other, "DROP").expect(404);
        await request(student, "WITHDRAW").expect(409);
        const key = randomUUID(),
          change = (await request(student, "DROP", key).expect(201)).body.data;
        assert.equal(
          (await request(student, "DROP", key).expect(201)).body.data.id,
          change.id,
        );
        await request(student, "DROP").expect(409);
        await call(student, "get", "/offerings/" + english + "/posts").expect(
          200,
        );
        await decideChange(cs, change.id).expect(404);
        await decideChange(doctor, change.id).expect(403);
        await decideChange(eng, change.id, "APPROVE", "").expect(400);
        assert.equal((await get(eng, list + "/counts")).drop, 1);
        assert.equal(
          (await get(eng, list + "?kind=DROP&q=ENG101&limit=1"))[0].id,
          change.id,
        );
        await policy({ addDropUntil: day(-1) });
        await decideChange(eng, change.id).expect(409);
        await decideChange(eng, change.id, "REJECT").expect(200);
        await policy({ addDropUntil: day(2) });
        const second = (await request(student, "DROP").expect(201)).body.data;
        await decideChange(eng, second.id).expect(200);
        await decideChange(eng, second.id).expect(200);
        await decideChange(root, second.id).expect(409);
        assert.equal(
          await db.registrationNotice.count({ where: { eventKey: second.id } }),
          1,
        );
        assert.equal(
          (await db.enrollment.findUniqueOrThrow({ where: { id } })).status,
          "DROPPED",
        );
        assert.ok(
          !(await get(student, "/me/schedule" + filter)).some(
            (r) => r.offeringId === english,
          ),
        );
        await call(student, "get", "/offerings/" + english + "/posts").expect(
          404,
        );
        const messages = await get(student, post + "/notices" + filter);
        assert.ok(
          messages.some(
            (m) =>
              m.outcome === "DROPPED" && m.reason === "Reviewed by the faculty",
          ),
        );
        const read = (who) =>
          call(who, "post", post + "/notices/" + messages[0].id + "/read").send(
            {},
          );
        await read(other).expect(200);
        assert.equal(
          (await get(student, post + "/notices" + filter))[0].readAt,
          null,
        );
        await read(student).expect(200);
        assert.ok((await get(student, post + "/notices" + filter))[0].readAt);
        const { deliver } =
          await import("../dist/modules/registration/notices.js");
        await deliver(db, async () => {
          throw Error("offline");
        });
        assert.ok(
          await db.registrationNotice.count({
            where: { attempts: 1, sentAt: null },
          }),
        );
        await db.registrationNotice.updateMany({ data: { nextAt: day(-1) } });
        const sent = [];
        await Promise.all([
          deliver(db, async (_, id) => {
            sent.push(id);
          }),
          deliver(db, async (_, id) => {
            sent.push(id);
          }),
        ]);
        assert.equal(new Set(sent).size, sent.length);
        assert.ok(sent.length > 0);
      },
    );
    await t.test(
      "waitlists require opt-in and admin revalidation, cancellation, timetable edits and lost response",
      async () => {
        const g = await db.offering.findUniqueOrThrow({
          where: { id: english },
          include: { facultyTerm: true },
        });
        const host = g.facultyTerm.facultyId === eng.user.facultyId ? eng : cs;
        const count = await db.enrollment.count({
          where: { offeringId: english, status: "ENROLLED" },
        });
        await db.offering.update({
          where: { id: english },
          data: { capacity: count },
        });
        await send(student, english, { waitlist: true }).expect(409);
        const toggle = (actor, enabled) =>
          call(actor, "post", list + "/groups/" + english + "/waitlist").send({
            enabled,
          });
        await toggle(host === eng ? cs : eng, true).expect(404);
        await toggle(host, true).expect(200);
        await send(student, english).expect(409);
        const queued = (
          await send(student, english, { waitlist: true }).expect(201)
        ).body.data;
        assert.equal(queued.status, "WAITLISTED");
        await decide(eng, queued.id).expect(409);
        await toggle(host, false).expect(409);
        const cancel = (a, id) =>
          call(a, "post", post + "/" + id + "/cancel").send({});
        assert.equal(
          (await get(student, post + "/notices" + filter)).some(
            (n) => n.outcome === "WAITLISTED",
          ),
          false,
        );
        const otherEnrollment = (
          await get(other, "/me/enrollments" + filter)
        ).find((e) => e.offeringId === english && e.status === "ENROLLED");
        const change = (
          await call(
            other,
            "post",
            post + "/" + otherEnrollment.id + "/changes",
          )
            .send({
              kind: "DROP",
              requestKey: randomUUID(),
              reason: "Release seat",
            })
            .expect(201)
        ).body.data;
        await call(eng, "post", list + "/" + change.id + "/change-decision")
          .send({ decision: "APPROVE", note: "Drop confirmed" })
          .expect(200);
        await send(other, english).expect(409);
        const later = (
          await send(other, english, { waitlist: true }).expect(201)
        ).body.data;
        assert.equal(
          (await get(other, "/me/enrollments" + filter)).find(
            (r) => r.id === later.id,
          ).queuePosition,
          2,
        );
        assert.equal(
          (await get(eng, list + "?status=WAITLISTED")).find(
            (r) => r.id === queued.id,
          ).queuePosition,
          1,
        );
        await decide(eng, later.id).expect(409);
        await cancel(other, queued.id).expect(404);
        await cancel(student, queued.id).expect(200);
        await cancel(student, queued.id).expect(200);
        await decide(eng, later.id).expect(200);
        const item = (
          await send(student, english, { waitlist: true }).expect(201)
        ).body.data;
        await db.offering.update({
          where: { id: english },
          data: { capacity: count + 1 },
        });
        const busy = await db.meeting.findFirstOrThrow({
          where: {
            sectionId: null,
            offering: {
              enrollments: {
                some: { studentTermId: term.id, status: "ENROLLED" },
              },
            },
          },
        });
        const clash = await db.meeting.create({
          data: {
            offeringId: english,
            kind: "LECTURE",
            room: "Temporary",
            weekday: busy.weekday,
            startsAt: busy.startsAt,
            endsAt: busy.endsAt,
          },
        });
        await decide(eng, item.id).expect(409);
        await db.meeting.delete({ where: { id: clash.id } });
        await cancel(student, item.id).expect(200);
        const key = randomUUID();
        const p = (
          await send(student, english, { requestKey: key }).expect(201)
        ).body.data;
        assert.equal(
          (await send(student, english, { requestKey: key }).expect(201)).body
            .data.id,
          p.id,
        );
        await cancel(student, p.id).expect(200);
        await db.offering.update({
          where: { id: english },
          data: { capacity: count },
        });
        const wait = (
          await send(student, english, { waitlist: true }).expect(201)
        ).body.data;
        await db.offering.update({
          where: { id: english },
          data: { capacity: count + 1 },
        });
        await decide(eng, wait.id).expect(200);
        await decide(eng, wait.id).expect(200);
        assert.equal(
          await db.registrationNotice.count({ where: { eventKey: wait.id } }),
          1,
        );
        await cancel(student, wait.id).expect(409);
        await policy({ addDropUntil: day(-1) });
        const withdrawal = (
          await call(student, "post", post + "/" + wait.id + "/changes")
            .send({
              kind: "WITHDRAW",
              requestKey: randomUUID(),
              reason: "Documented reason",
            })
            .expect(201)
        ).body.data;
        await call(
          root,
          "post",
          list + "/" + withdrawal.id + "/change-decision",
        )
          .send({ decision: "APPROVE", note: "Accepted by administration" })
          .expect(200);
        const result = (await get(student, "/me/enrollments" + filter)).find(
          (e) => e.id === wait.id,
        );
        assert.equal(result.status, "WITHDRAWN");
        assert.equal(result.band.code, "W");
        assert.equal(result.percentage, null);
        await send(student, english).expect(409);
        const termPath = list + "/terms/" + term.facultyTermId;
        await call(cs, "get", termPath + "/report").expect(404);
        const report = await get(eng, termPath + "/report");
        assert.ok(
          report.groups.length && report.students && report.locks.samples,
        );
        const extend = (hours) =>
          call(eng, "post", termPath + "/extension").send({
            hours,
            reason: "Campus closure",
          });
        await extend(200).expect(400);
        await extend(48).expect(200);
        await extend(72).expect(409);
        assert.equal((await preview(student)).window, "LATE");
      },
    );
  });
}
