import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readSheet } from "read-excel-file/node";
import { courseExport } from "../dist/modules/teaching/export.js";
import { suggest, rubric } from "../dist/modules/teaching/suggestions.js";

export function aiTests({ db, api, login, grader }) {
  test("Private AI grading guide and single-student Gemini workflow", async (t) => {
    const [doctor, other, student, second, ta, admin, root] = await Promise.all(
      [
        "nour",
        "aly",
        "2026-01-03-00001",
        "2026-01-03-00002",
        "hana.ta",
        "admin.eng",
        "superadmin",
      ].map(login),
    );
    await t.test("only Super Admin manages one masked connection", async () => {
      const adminCall = (user, method = "get") =>
        api[method]("/api/v1/admin/grading").set(
          "Authorization",
          "Bearer " + user.accessToken,
        );
      for (const user of [student, admin, ta, doctor]) {
        await adminCall(user).expect(403);
        await adminCall(user, "post").send({ action: "test" }).expect(403);
      }
      await adminCall(root).expect(200);
      await adminCall(root, "post")
        .send({ action: "replace", key: "short" })
        .expect(400);
      const key = "never-log-this-credential-example";
      const result = await adminCall(root, "post")
        .send({ action: "replace", key })
        .expect(200);
      assert.equal(result.body.data.configured, true);
      assert(!JSON.stringify(result.body).includes(key));
      await adminCall(root, "post").send({ action: "test" }).expect(200);
      assert.deepEqual(grader.calls, ["status", "replace", "test"]);
    });
    const old = await db.offering.findFirstOrThrow({
      where: { course: { code: "CSE101" }, state: "OPEN", code: "A" },
      include: {
        enrollments: {
          include: { studentTerm: { include: { student: true } } },
        },
      },
    });
    const course = await db.course.create({
      data: {
        code: "AIT777",
        titleEn: "Private grading",
        credits: 2,
        lectureHours: 2,
        tutorialHours: 0,
        labHours: 0,
        workshopHours: 0,
      },
    });
    const g = await db.offering.create({
      data: {
        courseId: course.id,
        doctorId: doctor.user.id,
        code: "A",
        state: "OPEN",
        capacity: 8,
        facultyTermId: old.facultyTermId,
      },
    });
    const section = await db.section.create({
      data: { offeringId: g.id, groupCode: "A", sectionCode: "1", capacity: 8 },
    });
    await db.sectionTa.create({
      data: { sectionId: section.id, taId: ta.user.id },
    });
    const ids = [];
    for (const s of [student, second]) {
      const orig = old.enrollments.find(
        (e) => e.studentTerm.student.userId === s.user.id,
      );
      const e = await db.enrollment.create({
        data: {
          studentTermId: orig.studentTermId,
          offeringId: g.id,
          sectionId: section.id,
          courseId: course.id,
          status: "ENROLLED",
          credits: 2,
          registeredAt: new Date(),
        },
      });
      ids.push(e.id);
    }
    const base = "/api/v1/teaching/" + g.id;
    const call = (who, method, path) =>
      api[method](base + path).set(
        "Authorization",
        "Bearer " + who.accessToken,
      );
    const post = (who, path, data, status = 200) =>
      call(who, "post", path).send(data).expect(status);
    const get = async (who, path, status = 200) =>
      (await call(who, "get", path).expect(status)).body.data;
    const at = (n) => new Date(Date.now() + n * 60000).toISOString();
    await post(doctor, "/plan", {
      action: "SAVE",
      revision: 0,
      item: {
        title: "Machine design",
        kind: "ASSIGNMENT",
        weight: 100,
        maxScore: 10,
        opensAt: at(-60),
        dueAt: at(30),
        closesAt: at(60),
      },
    });
    await post(doctor, "/plan", { action: "PUBLISH", revision: 1 });
    const task = (await get(doctor, "")).items[0].id,
      path = "/items/" + task,
      ai = path + "/ai",
      guides = ai + "/guides";
    const pdf = Buffer.from(
      "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF",
    );
    const submit = async (who, version) =>
      (
        await call(who, "post", path + "/submit")
          .field({ requestKey: randomUUID(), version: String(version) })
          .attach("file", pdf, "answer.pdf")
          .expect(201)
      ).body.data.id;
    const details = {
      version: 0,
      instructions: "الحل النموذجي الخاص · private formula",
      confirmed: true,
      questions: [
        {
          label: "Method",
          points: 6,
          criteria: [
            { label: "Formula", points: 2 },
            { label: "Approach", points: 4 },
          ],
        },
        {
          label: "Answer",
          points: 4,
          criteria: [{ label: "Units and result", points: 4 }],
        },
      ],
    };
    const state = (i = 0) => get(doctor, ai + "/review/" + ids[i]);
    const change = (p, data, status = 200) =>
      post(
        doctor,
        ai + "/items/" + p.id,
        { revision: p.revision, ...data },
        status,
      );
    const start = async (i = 0) => {
      const s = await state(i);
      return {
        requestKey: randomUUID(),
        anonymousDemo: true,
        enrollmentId: ids[i],
        guideId: s.guideId,
        revision: s.revision,
        submissionId: s.pdf.id,
      };
    };
    const publish = { action: "PUBLISH", confirmed: true, score: 8 };
    let guide;
    await t.test(
      "guide PDF is private, checked and versioned before any run",
      async () => {
        assert.deepEqual(await get(ta, guides), []);
        for (const who of [student, admin, root, other]) {
          const status = who === other ? 404 : 403;
          await get(who, guides, status);
          await post(who, guides, details, status);
          await post(who, ai + "/start", {}, who === other ? 400 : 403);
        }
        await post(
          doctor,
          guides,
          { ...details, questions: details.questions.slice(0, 1) },
          409,
        );
        const bad = structuredClone(details);
        bad.questions[0].criteria[0].points = 3;
        await post(doctor, guides, bad, 409);
        await post(doctor, guides, { ...details, confirmed: false }, 400);
        await call(doctor, "post", guides)
          .field("payload", JSON.stringify(details))
          .attach("file", pdf, "fake.pptx")
          .expect(415);
        await call(doctor, "post", guides)
          .field("payload", JSON.stringify(details))
          .attach("file", Buffer.from("bad"), "solution.pdf")
          .expect(415);
        guide = (
          await call(doctor, "post", guides)
            .field("payload", JSON.stringify(details))
            .attach("file", pdf, "solution.pdf")
            .expect(201)
        ).body.data;
        assert.equal(guide.version, 1);
        assert.equal(guide.fileKey, undefined);
        const file = guides + "/" + guide.id + "/file";
        assert.deepEqual(
          (await call(doctor, "get", file).expect(200)).body,
          pdf,
        );
        for (const who of [student, ta, admin, other])
          await call(who, "get", file).expect(
            who === other || who === ta ? 404 : 403,
          );
        await post(doctor, guides, details, 409);
        assert.match((await state()).reason, /No submission/);
        await submit(student, 0);
        await post(
          second,
          path + "/submit",
          { version: 0, requestKey: randomUUID(), response: "Typed work" },
          201,
        );
        assert.match((await state(1)).reason, /PDF/);
        assert.equal(await db.aiGradingRun.count(), 0);
      },
    );
    await t.test(
      "resubmission, guide change, rejection and two tabs cannot release stale work",
      async () => {
        const a = await start();
        await post(doctor, ai + "/start", { ...a, anonymousDemo: false }, 400);
        assert(!grader.calls.includes("grade"));
        grader.next = () => ({ error: "quota" });
        await post(doctor, ai + "/start", a, 503);
        grader.next = () => ({ scores: [{ id: "1.1", awarded: 500 }] });
        await post(doctor, ai + "/start", a, 409);
        assert.equal(await db.aiGradingRun.count(), 0);
        assert.equal((await state()).proposal, null);
        await post(other, ai + "/start", a, 404);
        await post(doctor, ai + "/start", { ...a, enrollmentId: ids[1] }, 409);
        await Promise.all([
          post(doctor, ai + "/start", a),
          post(doctor, ai + "/start", a),
        ]);
        assert.equal(await db.aiGradingRun.count(), 1);
        const one = (await state()).proposal;
        assert.equal(one.suggested, 7.5);
        assert.deepEqual(
          one.breakdown.map((v) => v.awarded),
          [1.5, 3, 3],
        );
        await change(one, { action: "SAVE", score: 8.125 });
        await change(one, publish, 409);
        const saved = (await state()).proposal;
        assert.equal(saved.reviewed, 8.125);
        assert.equal((await get(student, "")).items[0].result.locked, false);
        await submit(student, 1);
        assert((await state()).proposal.stale);
        await change(saved, publish, 409);
        await post(doctor, ai + "/start", await start());
        const prior = (await state()).proposal;
        guide = (await post(doctor, guides, { ...details, version: 1 }, 201))
          .body.data;
        assert.equal(guide.version, 2);
        assert.equal(guide.fileName, "solution.pdf");
        await change(prior, publish, 409);
        await post(doctor, ai + "/start", await start());
        const current = (await state()).proposal;
        await change(current, { action: "REJECT" });
        await change(current, publish, 409);
        assert.equal((await state()).proposal.decision, "REJECTED");
      },
    );
    await t.test(
      "an answer replaced while the provider is working is discarded",
      async () => {
        const a = await start();
        let next;
        const complete = new Promise((resolve) => {
          next = resolve;
        });
        let announce;
        const started = new Promise((resolve) => {
          announce = resolve;
        });
        grader.next = async (job) => {
          announce();
          await complete;
          return {
            scores: job.criteria.map((c) => ({ id: c.id, awarded: c.points })),
          };
        };
        const before = await db.aiGradingRun.count();
        const request = post(doctor, ai + "/start", a, 409).then((r) => r);
        await started;
        try {
          await submit(student, 2);
        } finally {
          next();
        }
        await request;
        assert.equal(await db.aiGradingRun.count(), before);
        assert.equal((await state()).proposal.decision, "REJECTED");
      },
    );
    await t.test(
      "manual grades win and private edits are never exported",
      async () => {
        await submit(second, 1);
        const b = await start(1);
        await post(doctor, ai + "/start", b);
        const pending = (await state(1)).proposal;
        await post(ta, path + "/grade", {
          enrollmentId: ids[1],
          revision: b.revision,
          score: 0,
          feedback: "Manual feedback",
        });
        await change(pending, publish, 409);
        assert.match((await state(1)).reason, /manual mark/);
        await post(doctor, ai + "/start", await start());
        const p = (await state()).proposal;
        await change(p, { action: "SAVE", score: 11 }, 409);
        await change(p, { action: "SAVE", score: 8 });
        assert.deepEqual(await get(ta, guides), []);
        assert.equal((await get(ta, ai + "/review/" + ids[0])).proposal, null);
        await post(ta, ai + "/items/" + p.id, { ...publish, revision: 1 }, 404);
        for (const who of [student, other]) {
          const status = who === other ? 404 : 403;
          await get(who, ai + "/review/" + ids[0], status);
          await post(
            who,
            ai + "/items/" + p.id,
            { ...publish, revision: 1 },
            status,
          );
        }
        for (const json of [
          await get(student, ""),
          await get(ta, path + "/roster"),
          await get(doctor, ""),
        ])
          assert.doesNotMatch(
            JSON.stringify(json),
            /private formula|solution\.pdf|breakdown|suggested|reviewed|"score":7\.5/,
          );
        const before = await courseExport(db, doctor.user, g.id);
        assert.equal((await readSheet(before.bytes, 2))[3][6], null);
      },
    );
    await t.test(
      "publication requires explicit confirmation, records one grade and releases only the number",
      async () => {
        const p = (await state()).proposal;
        await change(p, { ...publish, confirmed: false }, 400);
        await db.offering.update({
          where: { id: g.id },
          data: { state: "CLOSED" },
        });
        await change(p, publish, 409);
        await db.offering.update({
          where: { id: g.id },
          data: { state: "OPEN" },
        });
        await Promise.all([change(p, publish), change(p, publish)]);
        const mine = (await get(student, "")).items[0].result;
        assert.equal(mine.score, 8);
        assert.equal(mine.feedback, null);
        assert(mine.releasedAt);
        assert.equal(
          await db.auditEvent.count({
            where: { entityId: mine.id, action: "release_mark" },
          }),
          1,
        );
        assert.equal((await state()).proposal.decision, "PUBLISHED");
        assert.equal((await get(second, "")).items[0].result.score, null);
        await change(p, { ...publish, score: 9 }, 409);
        const after = await courseExport(db, doctor.user, g.id);
        assert.deepEqual((await readSheet(after.bytes, 2))[3].slice(6, 8), [
          8,
          "Released",
        ]);
      },
    );
    await t.test("invalid provider scores fail closed", () => {
      for (const values of [[], [1, 3, 2], [5, 1, 3], [1, 3, -2]]) {
        assert.throws(() =>
          suggest(details.questions, {
            scores: values.map((awarded, i) => ({
              id: rubric(details.questions)[i === 1 && values[0] === 1 ? 0 : i]
                .id,
              awarded,
            })),
          }),
        );
      }
    });
  });
}
