import { Router } from "express";
import type { Database } from "../../db.ts";
import { uuid } from "../../http.ts";
import { allow } from "../auth/access.ts";
import { group, mutate } from "./common.ts";
import { summary, roster, grade, publishSaved, release } from "./grades.ts";
import { changePlan } from "./plan.ts";
import { changeSession, displayCode, checkIn } from "./smartAttendance.ts";
import { sharedLimit } from "../auth/limits.ts";
import { record, attendance } from "./attendance.ts";
import { courseExport, gradebook } from "./export.ts";
import { aiGrading } from "./aiGrading.ts";
import { quiz, expireQuizzes } from "./quiz.ts";
import { submitWork, download } from "./work.ts";
import { alerts, readAlert, discussion } from "./communication.ts";

export function teaching(db: Database) {
  const r = Router(),
    learner = allow("STUDENT"),
    staff = allow("DOCTOR", "TA"),
    participant = allow("DOCTOR", "TA", "STUDENT");
  r.get("/me/teaching-notices", learner, async (req, res) => {
    res.json({
      data: await alerts(db, req.actor, uuid.parse(req.query.termId)),
    });
  });
  r.post("/me/teaching-notices/read", learner, async (req, res) => {
    res.json({ data: await readAlert(db, req.actor, req.body) });
  });
  r.put("/meetings/:id/attendance", staff, async (req, res) => {
    res.json({
      data: await record(db, req.actor, req.body, uuid.parse(req.params.id)),
    });
  });
  const base = "/teaching/:id",
    item = base + "/items/:task";
  aiGrading(r, db, item);
  r.get(base, participant, async (req, res) => {
    const id = uuid.parse(req.params.id);
    await group(db, req.actor, id);
    await expireQuizzes(db, id);
    res.json({
      data: await db.$transaction((tx) => summary(tx, req.actor, id), {
        isolationLevel: "RepeatableRead",
      }),
    });
  });
  r.get(base + "/gradebook", staff, async (req, res) => {
    res
      .set("Cache-Control", "private, no-store")
      .json({
        data: await gradebook(db, req.actor, uuid.parse(req.params.id)),
      });
  });
  r.get(
    base + "/export.xlsx",
    staff,
    sharedLimit(db, "teaching-export", 30, "actor"),
    async (req, res) => {
      const report = await courseExport(
        db,
        req.actor,
        uuid.parse(req.params.id),
      );
      res
        .set("Cache-Control", "private, no-store")
        .attachment(report.name)
        .send(report.bytes);
    },
  );
  r.get(
    base + "/attendance",
    allow("STUDENT", "DOCTOR", "TA", "SUPER_ADMIN", "FACULTY_ADMIN"),
    async (req, res) => {
      res.json({
        data: await db.$transaction(
          (tx) => attendance(tx, req.actor, uuid.parse(req.params.id)),
          { isolationLevel: "RepeatableRead", timeout: 15000 },
        ),
      });
    },
  );
  r.post(base + "/attendance/session", staff, async (req, res) => {
    res.json({
      data: await changeSession(
        db,
        req.actor,
        uuid.parse(req.params.id),
        req.body,
      ),
    });
  });
  r.post(base + "/attendance/qr", staff, async (req, res) => {
    res.set("Cache-Control", "private, no-store").json({
      data: await displayCode(
        db,
        req.actor,
        uuid.parse(req.params.id),
        req.body,
      ),
    });
  });
  r.post(
    base + "/attendance/check-in",
    learner,
    sharedLimit(db, "check-in", 60, "actor"),
    async (req, res) => {
      res.json({
        data: await checkIn(db, req.actor, uuid.parse(req.params.id), req.body),
      });
    },
  );
  r.post(base + "/attendance", staff, async (req, res) => {
    res.json({
      data: await record(
        db,
        req.actor,
        req.body,
        undefined,
        uuid.parse(req.params.id),
      ),
    });
  });
  r.post(base + "/plan", staff, async (req, res) => {
    res.json({
      data: await mutate(db, req.actor, uuid.parse(req.params.id), (tx, g) =>
        changePlan(tx, g, req.actor, req.body),
      ),
    });
  });
  r.post(base + "/discussions", participant, async (req, res) => {
    res.json({
      data: await mutate(db, req.actor, uuid.parse(req.params.id), (tx, g) =>
        discussion(tx, req.actor, g.id, req.body),
      ),
    });
  });
  r.get(item + "/roster", staff, async (req, res) => {
    const id = uuid.parse(req.params.id);
    await group(db, req.actor, id);
    await expireQuizzes(db, id);
    res.json({
      data: await roster(db, req.actor, id, uuid.parse(req.params.task)),
    });
  });
  r.post(item + "/submit", learner, async (req, res) => {
    await submitWork(db, req, res);
  });
  r.get(base + "/submissions/:receipt/file", participant, async (req, res) => {
    await download(db, req, res);
  });
  r.post(item + "/quiz", learner, async (req, res) => {
    res.json({
      data: await mutate(db, req.actor, uuid.parse(req.params.id), (tx, g) =>
        quiz(tx, g, req.actor, uuid.parse(req.params.task), req.body),
      ),
    });
  });
  r.post(item + "/grade", staff, async (req, res) => {
    res.json({
      data: await mutate(db, req.actor, uuid.parse(req.params.id), (tx, g) =>
        grade(tx, g, req.actor, uuid.parse(req.params.task), req.body),
      ),
    });
  });
  r.post(item + "/publish-grades", staff, async (req, res) => {
    res.json({
      data: await mutate(db, req.actor, uuid.parse(req.params.id), (tx, g) =>
        publishSaved(tx, g, req.actor, uuid.parse(req.params.task), req.body),
      ),
    });
  });
  r.post(item + "/release", staff, async (req, res) => {
    res.json({
      data: await mutate(db, req.actor, uuid.parse(req.params.id), (tx, g) =>
        release(tx, g, req.actor, uuid.parse(req.params.task), req.body),
      ),
    });
  });
  return r;
}
