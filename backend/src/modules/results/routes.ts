import { Router } from "express";
import { z } from "zod";
import type { Database, Transaction } from "../../db.ts";
import { allow, facultyScope } from "../auth/access.ts";
import { uuid } from "../../http.ts";
import { lockAcademicWrite } from "../registration/common.ts";
import { roster, decide } from "./workflow.ts";
import { transcript, saveRules } from "./progress.ts";
import { options, report, closeOrPlace } from "./term.ts";
export function results(db: Database) {
  const r = Router();
  const staff = allow("SUPER_ADMIN", "FACULTY_ADMIN", "DOCTOR"),
    admins = allow("SUPER_ADMIN", "FACULTY_ADMIN");
  const write = <T>(fn: (tx: Transaction) => Promise<T>) =>
    db.$transaction(
      async (tx) => {
        await lockAcademicWrite(tx);
        return fn(tx);
      },
      { timeout: 30000 },
    );
  const read = <T>(fn: (tx: Transaction) => Promise<T>) =>
    db.$transaction(fn, { timeout: 30000, isolationLevel: "RepeatableRead" });
  r.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  r.get("/terms", staff, async (req, res) => {
    res.json({ data: await read((tx) => options(tx, req.actor)) });
  });
  r.get("/roster", staff, async (req, res) => {
    const { termId, facultyId } = z
      .object({ termId: uuid, facultyId: uuid.optional() })
      .parse(req.query);
    if (req.actor.role !== "DOCTOR") facultyScope(req.actor, facultyId);
    res.json({
      data: await read((tx) => roster(tx, req.actor, termId, facultyId)),
    });
  });
  r.post("/decisions", staff, async (req, res) => {
    res.json({ data: await write((tx) => decide(tx, req.actor, req.body)) });
  });
  r.get("/advisees", allow("DOCTOR"), async (req, res) => {
    const termId = uuid.parse(req.query.termId),
      facultyId = uuid.parse(req.query.facultyId);
    const rows = await db.studentTerm.findMany({
      where: {
        termId,
        advisorId: req.actor.id,
        facultyTerm: { facultyId, archived: false, term: { archived: false } },
      },
      select: {
        student: {
          select: {
            id: true,
            studentNo: true,
            user: { select: { nameEn: true } },
          },
        },
      },
    });
    res.json({
      data: rows.map((r) => ({
        id: r.student.id,
        name: r.student.user.nameEn,
        studentNo: r.student.studentNo,
      })),
    });
  });
  r.get(
    "/transcript",
    allow("STUDENT", "DOCTOR", "SUPER_ADMIN", "FACULTY_ADMIN"),
    async (req, res) => {
      const studentId =
        req.actor.role === "STUDENT" && !req.query.studentId
          ? req.actor.student!.id
          : uuid.parse(req.query.studentId);
      const termId = uuid.optional().parse(req.query.termId);
      res.json({
        data: await read((tx) => transcript(tx, req.actor, studentId, termId)),
      });
    },
  );
  r.get("/reports/:id", admins, async (req, res) => {
    const id = uuid.parse(req.params.id);
    res.json({ data: await read((tx) => report(tx, req.actor, id)) });
  });
  r.post("/rules", admins, async (req, res) => {
    res.json({ data: await write((tx) => saveRules(tx, req.actor, req.body)) });
  });
  r.post("/terms", admins, async (req, res) => {
    res.json({
      data: await write((tx) => closeOrPlace(tx, req.actor, req.body)),
    });
  });
  return r;
}
