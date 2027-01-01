import { Router } from "express";
import { z } from "zod";
import type { Database } from "../../db.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { pagination, uuid } from "../../http.ts";
import { scope, queuePositions } from "./common.ts";
import { changeKind, closesAt } from "./policy.ts";

const filters = z.object({
  status: z
    .enum(["PENDING_REVIEW", "ENROLLED", "REJECTED", "CANCELLED", "WAITLISTED"])
    .default("PENDING_REVIEW"),
  facultyId: uuid.optional(),
  termId: uuid.optional(),
  kind: z.enum(["ADD", "DROP", "WITHDRAW"]).default("ADD"),
  q: z.string().trim().max(100).default(""),
});
const review = {
  id: true,
  reviewedAt: true,
  decisionNote: true,
  reviewer: { select: { nameEn: true } },
} as const;
const base = {
  ...review,
  requestedAt: true,
  exceptionReason: true,
  credits: true,
  course: { select: { code: true, titleEn: true } },
  studentTerm: {
    select: {
      facultyTerm: {
        include: {
          faculty: { select: { id: true, name: true } },
          term: { select: { archived: true } },
        },
      },
      student: {
        select: {
          studentNo: true,
          user: { select: { nameEn: true } },
          currentProgram: { select: { name: true } },
        },
      },
    },
  },
  offering: {
    select: {
      code: true,
      state: true,
      capacity: true,
      doctor: { select: { nameEn: true } },
      facultyTerm: {
        select: {
          term: { select: { id: true, startYear: true, season: true } },
        },
      },
      _count: {
        select: {
          enrollments: {
            where: {
              status: {
                in: ["ENROLLED", "COMPLETED"] as ("ENROLLED" | "COMPLETED")[],
              },
            },
          },
        },
      },
    },
  },
} as const;
type Row = Prisma.EnrollmentGetPayload<{ select: typeof base }>;
function view(
  { studentTerm, offering, ...row }: Row,
  kind: string,
  status: string,
) {
  const p = studentTerm.facultyTerm,
    now = new Date();
  const active =
    kind === "ADD"
      ? closesAt(p, now)
      : kind === "DROP"
        ? p.addDropUntil
        : p.withdrawUntil;
  return {
    ...row,
    kind,
    status,
    credits: row.credits.toNumber(),
    closesAt: active,
    faculty: p.faculty,
    program: studentTerm.student.currentProgram.name,
    studentTerm: {
      student: {
        studentNo: studentTerm.student.studentNo,
        user: studentTerm.student.user,
      },
    },
    offering: { code: offering.code, facultyTerm: offering.facultyTerm },
    groupState: offering.state,
    registrationClosed:
      p.archived ||
      p.term.archived ||
      !active ||
      (kind !== "ADD" && changeKind(p, now) !== kind),
    doctor: offering.doctor.nameEn,
    capacity: offering.capacity,
    seats: Math.max(0, offering.capacity - offering._count.enrollments),
  };
}
export function reviewQueue(db: Database) {
  const r = Router();
  r.get("/counts", async (req, res) => {
    const { facultyId, termId } = filters.parse(req.query);
    const enrollment = {
      AND: [scope(req.actor, facultyId), { studentTerm: { termId } }],
    };
    const [add, waiting, changes] = await Promise.all([
      db.enrollment.count({
        where: { ...enrollment, status: "PENDING_REVIEW" },
      }),
      db.enrollment.count({ where: { ...enrollment, status: "WAITLISTED" } }),
      db.registrationChange.groupBy({
        by: ["kind"],
        where: { status: "PENDING_REVIEW", enrollment },
        _count: true,
      }),
    ]);
    const count = (k: string) => changes.find((c) => c.kind === k)?._count ?? 0;
    res.json({
      data: { add, waiting, drop: count("DROP"), withdraw: count("WITHDRAW") },
    });
  });
  r.get("/", async (req, res) => {
    const { facultyId, termId, q, kind, status } = filters.parse(req.query);
    const page = pagination.parse(req.query);
    const text = {
      contains: q.replace(/[\\%_]/g, "\\$&"),
      mode: "insensitive" as const,
    };
    const clauses: Prisma.EnrollmentWhereInput[] = [
      scope(req.actor, facultyId),
      { studentTerm: { termId } },
    ];
    if (q)
      clauses.push({
        OR: [
          { studentTerm: { student: { studentNo: text } } },
          { studentTerm: { student: { user: { nameEn: text } } } },
          { studentTerm: { student: { currentProgram: { name: text } } } },
          { course: { code: text } },
          { course: { titleEn: text } },
          { offering: { code: text } },
          ...(/^\d{4}$/.test(q)
            ? [{ studentTerm: { term: { startYear: Number(q) } } }]
            : []),
        ],
      });
    const enrollment = { AND: clauses };
    if (kind !== "ADD") {
      const where = {
        enrollment,
        kind,
        status: status === "ENROLLED" ? "APPROVED" : status,
      };
      const [total, changes] = await db.$transaction([
        db.registrationChange.count({ where }),
        db.registrationChange.findMany({
          where,
          ...page,
          orderBy: [
            { createdAt: status === "PENDING_REVIEW" ? "asc" : "desc" },
            { id: "asc" },
          ],
          select: {
            ...review,
            createdAt: true,
            reason: true,
            enrollment: { select: base },
          },
        }),
      ]);
      res.json({
        total,
        data: changes.map(({ enrollment, createdAt, reason, ...change }) => ({
          ...view(enrollment, kind, where.status),
          ...change,
          requestedAt: createdAt,
          exceptionReason: reason,
        })),
      });
      return;
    }
    const where = {
      ...enrollment,
      status,
      ...(status === "ENROLLED" ? { reviewedAt: { not: null } } : {}),
    };
    const [total, rows] = await db.$transaction([
      db.enrollment.count({ where }),
      db.enrollment.findMany({
        where,
        select: base,
        ...page,
        orderBy: [
          status === "WAITLISTED"
            ? { queuedAt: "asc" }
            : status === "PENDING_REVIEW"
              ? { requestedAt: "asc" }
              : { requestedAt: "desc" },
          { id: "asc" },
        ],
      }),
    ]);
    const positions = await queuePositions(
      db,
      status === "WAITLISTED" ? rows.map((r) => r.id) : [],
    );
    res.json({
      total,
      data: rows.map((row) => ({
        ...view(row, kind, status),
        queuePosition: positions.get(row.id),
      })),
    });
  });
  return r;
}
