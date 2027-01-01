import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { batchFixture } from "./batch-fixture.mjs";
import { fixtureGrader } from "./grading-fixture.mjs";
import { processOne } from "../dist/modules/teaching/aiQueue.js";
import { readSheet } from "read-excel-file/node";
import { courseExport } from "../dist/modules/teaching/export.js";

export function batchTests({ db, api, login }) {
  test("Batch grading lifecycle and isolation", async (t) => {
    const [doc, student, ta, other, admin] = await Promise.all(
      ["nour", "2026-01-03-00001", "hana.ta", "aly", "admin.eng"].map(login),
    );
    const { group, task, guide } = await batchFixture(db);
    const grader = fixtureGrader();
    const prefix = "/api/v1/teaching/" + group.id,
      ai = "/items/" + task.id + "/ai",
      path = ai + "/batches";
    const call = (user, method, url) =>
      api[method](prefix + url).set(
        "Authorization",
        "Bearer " + user.accessToken,
      );
    const get = async (id) =>
      (await call(doc, "get", path + (id ? "?run=" + id : "")).expect(200)).body
        .data;
    const post = async (url, body, status = 200, user = doc) =>
      (await call(user, "post", url).send(body).expect(status)).body.data;
    const create = async (n = 0) => {
      const { roster, guide } = await get();
      const people = roster.filter((r) => !r.reason && !r.busyRun);
      return {
        guideId: guide.id,
        scope: n ? "SELECTED" : "ALL",
        requestKey: randomUUID(),
        anonymousDemo: true,
        rows: people
          .slice(0, n || undefined)
          .map(({ enrollmentId, submissionId, revision }) => ({
            enrollmentId,
            submissionId,
            revision,
          })),
      };
    };
    const run = async (n = 0) => (await post(path, await create(n))).id;
    const work = () => processOne(db, grader);
    const rows = async (id) => (await get(id)).run.rows;
    const publish = (items) => ({
      action: "PUBLISH",
      confirmed: true,
      rows: items.map((i) => ({
        id: i.id,
        revision: i.revision,
        score: i.reviewed ?? i.suggested,
      })),
    });
    const act = (id, data, status) => post(path + "/" + id, data, status);
    const whileGrading = async (id, action) => {
      const [item] = await rows(id);
      let entered = false;
      let failure;
      grader.next = async (job) => {
        entered = true;
        try {
          await action(item);
        } catch (err) {
          failure = err;
        }
        return {
          scores: job.criteria.map((c) => ({ id: c.id, awarded: c.points })),
        };
      };
      assert(await work());
      if (failure) throw failure;
      assert(entered);
      return (await rows(id))[0];
    };
    const change = (row, score, expected = 200) =>
      post(
        ai + "/items/" + row.id,
        { action: "SAVE", score, revision: row.revision },
        expected,
      );
    await t.test(
      "Assigned staff preview, exact scope and idempotent starts",
      async () => {
        for (const user of [student, ta, admin, other])
          await call(user, "get", path).expect(
            user === other || user === ta ? 404 : 403,
          );
        const preview = await get();
        assert.equal(preview.roster.length, 32);
        assert.equal(preview.roster.filter((r) => r.reason).length, 2);
        assert.doesNotMatch(JSON.stringify(preview), /fileKey|passwordHash/);
        const body = await create(2);
        for (const user of [ta, admin, student])
          await post(path, body, user === ta ? 404 : 403, user);
        await post(path, { ...body, anonymousDemo: false }, 400);
        await post(path, { ...body, scope: "ALL" }, 409);
        await post(path, { ...body, rows: [body.rows[0], body.rows[0]] }, 409);
        const [a, b] = await Promise.all([post(path, body), post(path, body)]);
        assert.equal(a.id, b.id);
        const parallel = await db.offering.create({
          data: {
            courseId: group.courseId,
            facultyTermId: group.facultyTermId,
            doctorId: group.doctorId,
            code: "Y",
            capacity: 40,
            state: "OPEN",
          },
        });
        const foreign = "/api/v1/teaching/" + parallel.id + path;
        await api
          .get(foreign + "?run=" + a.id)
          .set("Authorization", "Bearer " + doc.accessToken)
          .expect(404);
        await api
          .post(foreign + "/" + a.id)
          .set("Authorization", "Bearer " + doc.accessToken)
          .send({ action: "CANCEL", discard: true })
          .expect(404);
        for (const user of [student, ta, admin])
          await post(
            path + "/" + a.id,
            { action: "CANCEL", discard: true },
            user === ta ? 404 : 403,
            user,
          );
        await post(path, { ...body, requestKey: randomUUID() }, 409);
        await post(path, { ...body, rows: body.rows.slice(1) }, 409);
        assert.equal(grader.calls.length, 0);
        await work();
        let resolve, started;
        const wait = new Promise((done) => (started = done));
        grader.next = (job) =>
          new Promise((done) => {
            resolve = () =>
              done({
                scores: job.criteria.map((c) => ({
                  id: c.id,
                  awarded: c.points,
                })),
              });
            started();
          });
        const pending = work();
        await wait;
        await act(a.id, { action: "CANCEL", discard: false });
        resolve();
        await pending;
        const decisions = (await rows(a.id)).map((i) => i.decision).sort();
        assert.deepEqual(decisions, ["CANCELLED", "READY"]);
        await act(a.id, { action: "CANCEL", discard: true });
        assert((await rows(a.id)).every((i) => i.suggested === null));
        assert.equal(await work(), false);
      },
    );
    await t.test(
      "Restart recovery, retry and guide version comparison preserve a private edit",
      async () => {
        const id = await run(1);
        const first = (await rows(id))[0];
        await db.aiGradingItem.update({
          where: { id: first.id },
          data: {
            decision: "RUNNING",
            attempts: 1,
            leaseId: randomUUID(),
            leaseUntil: new Date(Date.now() - 1000),
          },
        });
        grader.next = async () => ({ error: "busy" });
        await work();
        assert.equal((await rows(id))[0].decision, "QUEUED");
        await db.aiGradingItem.update({
          where: { id: first.id },
          data: { availableAt: new Date(0) },
        });
        grader.next = async () => ({ error: "busy" });
        await work();
        const failed = (await rows(id))[0];
        assert.equal(failed.decision, "FAILED");
        await act(id, {
          action: "RETRY",
          anonymousDemo: true,
          rows: [{ id: first.id, revision: failed.revision }],
        });
        await work();
        const ready = (await rows(id))[0];
        assert.equal(ready.suggested, 7.5);
        await change(ready, 8);
        const old = (await rows(id))[0];
        await post(
          ai + "/guides",
          {
            version: 1,
            confirmed: true,
            instructions: "Accept equivalent methods.",
            questions: guide.questions,
          },
          201,
        );
        assert((await rows(id))[0].stale);
        await act(id, publish([old]), 409);
        const next = await run(1);
        await work();
        const fresh = (await rows(next))[0];
        assert.equal(fresh.previous.version, 1);
        assert.equal(fresh.reviewed, 8);
        assert.equal((await rows(id))[0].decision, "SUPERSEDED");
        await change(old, 2, 409);
        const me = (await call(student, "get", "").expect(200)).body.data;
        assert.equal(me.items[0].result.score, null);
        assert.doesNotMatch(
          JSON.stringify(me),
          /reviewed|suggested|breakdown|guideId|Accept equivalent/,
        );
      },
    );
    await t.test(
      "Quota stops the remaining queue until explicit retry, including after a restart",
      async () => {
        const before = grader.calls.length;
        const id = await run(8);
        grader.next = async () => ({ error: "quota" });
        assert(await work());
        assert.equal(await work(), false);
        const list = await rows(id);
        assert(
          list.every(
            (r) =>
              r.decision === "FAILED" &&
              r.issue === "quota" &&
              r.suggested === null,
          ),
        );
        assert.equal(grader.calls.length, before + 1);
        assert.equal(list.filter((r) => r.attempts === 0).length, 7);
        const first = list[0];
        const retry = {
          action: "RETRY",
          anonymousDemo: true,
          rows: [{ id: first.id, revision: first.revision }],
        };
        const { config } = await import("../dist/config.js");
        const old = config.GRADING_OFFLINE;
        try {
          config.GRADING_OFFLINE = true;
          await act(id, retry, 503);
          await post(path, await create(1), 503);
          await post(ai + "/start", {}, 503);
          assert.equal(await work(), false);
        } finally {
          config.GRADING_OFFLINE = old;
        }
        await act(id, retry);
        assert(await work());
        assert.equal(await work(), false);
        assert.equal(grader.calls.length, before + 2);
      },
    );
    await t.test(
      "A recovered worker wins against the first worker's late reply",
      async () => {
        const id = await run(1);
        const row = await whileGrading(id, async (item) => {
          await db.aiGradingItem.update({
            where: { id: item.id },
            data: { leaseUntil: new Date(0) },
          });
          assert(await work());
        });
        assert.equal(row.decision, "READY");
        assert.equal(row.attempts, 2);
        assert.equal(row.suggested, 7.5);
        assert.equal(await work(), false);
      },
    );
    await t.test(
      "A new guide during inference invalidates the old response",
      async () => {
        const id = await run(1);
        const item = await whileGrading(id, () =>
          post(
            ai + "/guides",
            {
              version: 2,
              confirmed: true,
              instructions: "Check the dimensions independently.",
              questions: guide.questions,
            },
            201,
          ),
        );
        assert.equal(item.decision, "STALE");
        assert.equal(item.suggested, null);
      },
    );
    await t.test(
      "30 submissions, three failures, atomic review and exactly 27 numeric releases",
      async () => {
        const id = await run();
        for (const error of ["pdf", "unclear", "blocked"]) {
          grader.next = async () => ({ error });
          assert(await work());
        }
        for (let n = 0; n < 14; n++) await Promise.all([work(), work()]);
        let list = await rows(id);
        const ready = list.filter((r) => r.decision === "READY");
        assert.deepEqual(
          list
            .filter((r) => r.issue)
            .map((r) => r.issue)
            .sort(),
          ["blocked", "pdf", "unclear"],
        );
        assert.equal(ready.length, 27);
        assert.equal(
          list.filter((r) => r.decision === "FAILED" && r.suggested === null)
            .length,
          3,
        );
        const old = publish(ready);
        await change(ready.at(-1), 9);
        await act(id, old, 409);
        assert.equal(
          await db.assessmentResult.count({
            where: { assessmentId: task.id, releasedAt: { not: null } },
          }),
          0,
        );
        list = await rows(id);
        const approved = publish(list.filter((r) => r.decision === "READY"));
        await act(id, { ...approved, confirmed: false }, 400);
        await act(
          id,
          { ...approved, rows: [{ ...approved.rows[0], score: 10 }] },
          409,
        );
        await Promise.all([act(id, approved), act(id, approved)]);
        const marks = await db.assessmentResult.findMany({
          where: { assessmentId: task.id, releasedAt: { not: null } },
        });
        assert.equal(marks.length, 27);
        assert.equal(marks.filter((m) => m.score.eq(9)).length, 1);
        assert(marks.every((m) => m.feedback === null && m.revision === 3));
        const file = await courseExport(db, doc.user, group.id);
        const excel = await readSheet(file.bytes, 2);
        for (const sheet of [1, 2, 3])
          assert.doesNotMatch(
            JSON.stringify(await readSheet(file.bytes, sheet)),
            /Check the dimensions|Check units and method|suggested|reviewed|breakdown|gemini|assess this work reliably/i,
          );
        assert.equal(excel.filter((row) => row[7] === "Released").length, 27);
        assert.equal(excel.filter((row) => row[6] === 9).length, 1);
        assert.equal((await create()).rows.length, 3);
      },
    );
    await t.test(
      "Replaced submission and manual marking block late suggestions and publication",
      async () => {
        const id = await run(2);
        const items = await rows(id);
        const amend = async (row) => {
          const old = await db.submissionRevision.findUniqueOrThrow({
            where: { id: row.submissionId },
          });
          await db.submissionRevision.create({
            data: {
              requestKey: randomUUID(),
              version: old.version + 1,
              resultId: old.resultId,
              response: "Updated work",
            },
          });
          await db.assessmentResult.update({
            where: { id: old.resultId },
            data: { revision: { increment: 1 } },
          });
        };
        await amend(items[0]);
        await work();
        await work();
        const list = await rows(id);
        assert.equal(list[0].decision, "STALE");
        assert.equal(list[1].decision, "READY");
        await post("/items/" + task.id + "/grade", {
          enrollmentId: list[1].enrollmentId,
          score: 6,
          revision: 1,
        });
        await act(id, publish([list[1]]), 409);
        assert((await rows(id))[1].stale);
        const last = await run(1);
        const locked = await whileGrading(last, async (row) => {
          const ft = await db.facultyTerm.findUniqueOrThrow({
            where: { id: group.facultyTermId },
          });
          const band = await db.gradeBand.findFirstOrThrow({
            where: {
              facultyId: ft.facultyId,
              version: ft.scaleVersion,
              minPct: { lte: 80 },
            },
            orderBy: { minPct: "desc" },
          });
          await db.resultRevision.create({
            data: {
              enrollmentId: row.enrollmentId,
              version: 1,
              source: "MANUAL",
              percentage: 80,
              bandId: band.id,
              submittedBy: doc.user.id,
              reason: "Test concurrent result",
              snapshot: [],
            },
          });
        });
        assert.equal(locked.decision, "STALE");
        assert.equal(locked.suggested, null);
        await db.resultRevision.update({
          where: {
            enrollmentId_version: {
              enrollmentId: locked.enrollmentId,
              version: 1,
            },
          },
          data: {
            state: "RETURNED",
            reviewedBy: admin.user.id,
            reviewedAt: new Date(),
            decision: "Review required",
          },
        });
        const reassigned = await run(1);
        await db.offering.update({
          where: { id: group.id },
          data: { doctorId: other.user.id },
        });
        await call(doc, "get", path).expect(404);
        await call(other, "get", path + "?run=" + reassigned).expect(404);
        await work();
        assert.equal(
          (
            await db.aiGradingItem.findFirstOrThrow({
              where: { runId: reassigned },
            })
          ).decision,
          "STALE",
        );
        await db.offering.update({
          where: { id: group.id },
          data: { doctorId: doc.user.id },
        });
        const concurrent = await run(1);
        const late = await whileGrading(concurrent, async (row) => {
          const e = await db.enrollment.findUniqueOrThrow({
            where: { id: row.enrollmentId },
          });
          await db.sectionTa.create({
            data: { sectionId: e.sectionId, taId: ta.user.id },
          });
          await post(
            "/items/" + task.id + "/grade",
            { enrollmentId: row.enrollmentId, score: 0, revision: 1 },
            200,
            ta,
          );
        });
        assert.equal(late.decision, "STALE");
        assert.equal(late.suggested, null);
        const manual = await db.assessmentResult.findFirstOrThrow({
          where: { assessmentId: task.id, enrollmentId: late.enrollmentId },
        });
        assert(manual.score.eq(0));
        assert.equal(manual.releasedAt, null);
      },
    );
  });
}
