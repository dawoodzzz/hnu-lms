import { Router } from "express";
import { z } from "zod";
import { audit, type Database } from "../../db.ts";
import { uuid } from "../../http.ts";
import { facultyScope } from "../auth/access.ts";
import { conflict, lockAcademicWrite, lockMetrics } from "./common.ts";
import { conflicts, lastDeadline, closesAt } from "./policy.ts";

const reason = z.string().trim().min(3).max(500);
const live = {
  where: {
    status: { in: ["ENROLLED", "COMPLETED"] as ("ENROLLED" | "COMPLETED")[] },
  },
};
const slot = { startsAt: true, endsAt: true, weekday: true } as const;
export function controls(db: Database) {
  const r = Router();
  r.post("/groups/:id/waitlist", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { enabled } = z
      .strictObject({ enabled: z.boolean() })
      .parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await lockAcademicWrite(tx);
      const g = await tx.offering.findFirstOrThrow({
        where: {
          id,
          facultyTerm: {
            facultyId: facultyScope(req.actor),
            archived: false,
            term: { archived: false },
          },
        },
      });
      if (
        !enabled &&
        (await tx.enrollment.count({
          where: { offeringId: id, status: "WAITLISTED" },
        }))
      )
        conflict("Review waiting students before disabling the queue.");
      if (g.waitlistEnabled !== enabled)
        await audit(
          tx,
          req.actor.id,
          enabled ? "enable_waitlist" : "disable_waitlist",
          id,
          "offering",
        );
      return tx.offering.update({
        where: { id },
        data: { waitlistEnabled: enabled },
        select: { id: true, waitlistEnabled: true },
      });
    });
    res.json({ data });
  });
  r.post("/terms/:id/extension", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z
      .strictObject({ hours: z.number().int().min(1).max(168), reason })
      .parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await lockAcademicWrite(tx);
      const p = await tx.facultyTerm.findFirstOrThrow({
        where: {
          id,
          facultyId: facultyScope(req.actor),
          archived: false,
          term: { archived: false },
        },
      });
      const end = new Date(+lastDeadline(p) + input.hours * 3600000);
      if (p.extensionUntil || end <= new Date() || end > p.withdrawUntil)
        conflict(
          "Only one extension of up to 7 days is allowed, ending no later than the withdrawal deadline.",
        );
      await audit(
        tx,
        req.actor.id,
        "extend_registration",
        id,
        "faculty_term",
        end.toISOString() + " · " + input.reason,
      );
      return tx.facultyTerm.update({
        where: { id },
        data: { extensionUntil: end },
        select: { id: true, extensionUntil: true },
      });
    });
    res.json({ data });
  });
  r.get("/terms/:id/report", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const data = await db.$transaction(
      async (tx) => {
        const p = await tx.facultyTerm.findFirstOrThrow({
          where: { id, facultyId: facultyScope(req.actor) },
          include: { term: true },
        });
        const groups = await tx.offering.findMany({
          where: { facultyTermId: id, state: { not: "CANCELLED" } },
          orderBy: [{ course: { code: "asc" } }, { code: "asc" }],
          select: {
            id: true,
            code: true,
            capacity: true,
            waitlistEnabled: true,
            course: { select: { code: true } },
            meetings: {
              where: { kind: { not: "EXAM" } },
              select: { ...slot, sectionId: true },
            },
            enrollments: {
              where: {
                status: {
                  in: ["ENROLLED", "COMPLETED", "WAITLISTED", "PENDING_REVIEW"],
                },
              },
              select: { status: true, sectionId: true },
            },
            sections: {
              select: {
                id: true,
                sectionCode: true,
                capacity: true,
                _count: {
                  select: {
                    enrollments: live,
                    assistants: {
                      where: { ta: { state: "ACTIVE", role: "TA" } },
                    },
                  },
                },
              },
            },
          },
        });
        const students = await tx.studentTerm.findMany({
          where: {
            facultyTermId: id,
            student: { currentProgram: { facultyId: p.facultyId } },
          },
          select: {
            overrideReason: true,
            student: { select: { studentNo: true } },
            enrollments: {
              ...live,
              select: {
                credits: true,
                course: { select: { credits: true } },
                section: { select: { meetings: { select: slot } } },
                offering: {
                  select: {
                    meetings: { where: { sectionId: null }, select: slot },
                  },
                },
              },
            },
          },
        });
        const now = new Date(),
          pendingWhere = {
            studentTerm: {
              facultyTermId: id,
              student: { currentProgram: { facultyId: p.facultyId } },
            },
          };
        const [pending, changes, stale, staleChanges, retrying] =
          await Promise.all([
            tx.enrollment.count({
              where: { ...pendingWhere, status: "PENDING_REVIEW" },
            }),
            tx.registrationChange.count({
              where: { enrollment: pendingWhere, status: "PENDING_REVIEW" },
            }),
            tx.enrollment.count({
              where: {
                ...pendingWhere,
                status: { in: ["PENDING_REVIEW", "WAITLISTED"] },
                requestedAt: { lt: new Date(+now - 86400000) },
              },
            }),
            tx.registrationChange.count({
              where: {
                enrollment: pendingWhere,
                status: "PENDING_REVIEW",
                createdAt: { lt: new Date(+now - 86400000) },
              },
            }),
            tx.registrationNotice.count({
              where: {
                enrollment: pendingWhere,
                sentAt: null,
                attempts: { gt: 0 },
              },
            }),
          ]);
        const rows = groups.map((g) => {
          const issues: string[] = [];
          const lecture = g.meetings.filter((m) => !m.sectionId);
          if (!lecture.length) issues.push("Missing group meeting");
          if (conflicts(lecture, [])) issues.push("Overlapping group meetings");
          const active = g.enrollments.filter(
            (e) => e.status === "ENROLLED" || e.status === "COMPLETED",
          ).length;
          const waiting = g.enrollments.filter(
            (e) => e.status === "WAITLISTED",
          ).length;
          if (active > g.capacity) issues.push("Over capacity");
          if (g.enrollments.length > g.capacity)
            issues.push("Demand exceeds seats");
          if (
            g.sections.length &&
            g.sections.reduce((n, s) => n + s.capacity, 0) < g.capacity
          )
            issues.push("Insufficient section capacity");
          if (
            g.sections.length &&
            g.sections.reduce((n, s) => n + s._count.enrollments, 0) !== active
          )
            issues.push("Section roster mismatch");
          const sections = g.sections.map((s) => {
            const times = g.meetings.filter((m) => m.sectionId === s.id);
            if (!times.length)
              issues.push("Missing section meeting · " + s.sectionCode);
            if (conflicts(times, lecture))
              issues.push("Overlapping section · " + s.sectionCode);
            if (!s._count.assistants)
              issues.push("Missing TA · " + s.sectionCode);
            if (s._count.enrollments > s.capacity)
              issues.push("Section over capacity · " + s.sectionCode);
            return (
              s.sectionCode +
              " (" +
              s._count.enrollments +
              "/" +
              s.capacity +
              ")"
            );
          });
          return {
            id: g.id,
            label: g.course.code + " · " + g.code,
            active,
            capacity: g.capacity,
            waiting,
            enabled: g.waitlistEnabled,
            issues,
            sections,
          };
        });
        const loads = students.map((s) => {
          const issues: string[] = [];
          if (s.overrideReason) issues.push("Placement override");
          if (s.enrollments.some((e) => !e.credits.equals(e.course.credits)))
            issues.push("Credit mismatch");
          if (
            conflicts(
              s.enrollments.flatMap((e) => [
                ...e.offering.meetings,
                ...(e.section?.meetings ?? []),
              ]),
              [],
            )
          )
            issues.push("Timetable conflict");
          const credits = s.enrollments.reduce(
            (n, e) => n + e.credits.toNumber(),
            0,
          );
          if (
            credits >
            Math.max(p.highLimit.toNumber(), p.entrantLimit?.toNumber() ?? 0)
          )
            issues.push("Above maximum load");
          return {
            student: s.student.studentNo,
            credits: +credits.toFixed(2),
            courses: s.enrollments.length,
            issues,
          };
        });
        return {
          groups: rows,
          students: loads.length,
          exceptions: loads.filter((s) => s.issues.length),
          credits: +loads.reduce((n, s) => n + s.credits, 0).toFixed(2),
          pending: pending + changes,
          stale: stale + staleChanges,
          retrying,
          locks: lockMetrics(),
          closesAt: closesAt(p, now),
          deadline: lastDeadline(p),
          extensionUntil: p.extensionUntil,
          archived: p.archived || p.term.archived,
          withdrawUntil: p.withdrawUntil,
        };
      },
      { isolationLevel: "RepeatableRead", timeout: 20000 },
    );
    res.json({ data });
  });
  return r;
}
