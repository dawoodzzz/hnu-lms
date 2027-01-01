import { config } from "../../config.ts";
import type { RequestHandler } from "express";
import type { Prisma, UserRole } from "../../generated/prisma/client.ts";
import type { Database } from "../../db.ts";
import { forbidden, unauthorized } from "../../http.ts";
import { refreshDigest, verifyToken } from "./security.ts";

export const identity = {
  id: true, email: true, nameEn: true, nameAr: true, role: true, state: true,
  facultyId: true, programId: true, employeeNo: true,
  student: { select: {
    id: true, studentNo: true, status: true, currentProgramId: true,
    currentProgram: { select: { facultyId: true, name: true, faculty: { select: { name: true } } } },
  } },
} satisfies Prisma.UserSelect;
export type Principal = Prisma.UserGetPayload<{ select: typeof identity }>;

declare global {
  namespace Express {
    interface Request {
      actor: Principal;
      sessionId: string;
    }
  }
}

export function authenticate(db: Database, mode: "bearer" | "media" = "bearer"): RequestHandler {
  return async (req, _res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.get("authorization") ?? "")?.[1];
    // Only the read-only file route can use the current session cookie. Never rotate it on a range request.
    const cookie = mode === "media" && !req.get("authorization")
      ? req.get("cookie")?.split(/;\s*/).find(c => c.startsWith("hnu_refresh="))?.slice("hnu_refresh=".length)
      : undefined;
    const claims = cookie ? await verifyToken(cookie, "refresh") : await verifyToken(token, "access");
    // Resolve live account state, role and scope on every protected request.
    const session = await db.authSession.findFirst({
      where: { ...claims, ...(cookie ? { refreshDigest: refreshDigest(cookie) } : {}),
        revokedAt: null, expiresAt: { gt: new Date() }, user: { state: "ACTIVE" } },
      select: { mfaVerified:true, user: { select: identity } },
    });
    if (!session || (config.MFA_KEY && !session.mfaVerified && ["SUPER_ADMIN","FACULTY_ADMIN"].includes(session.user.role))) throw unauthorized();
    req.actor = session.user;
    req.sessionId = claims.id;
    next();
  };
}

export function allow(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!roles.includes(req.actor.role)) throw forbidden();
    next();
  };
}

export function facultyScope(actor: Principal, requested?: string) {
  if (actor.role === "SUPER_ADMIN") return requested;
  const id = actor.facultyId ?? actor.student?.currentProgram.facultyId;
  if (!id || (requested && id !== requested)) throw forbidden();
  return id;
}

export function offeringScope(actor: Principal): Prisma.OfferingWhereInput {
  switch (actor.role) {
    case "SUPER_ADMIN": return {};
    case "FACULTY_ADMIN": return { facultyTerm: { facultyId: facultyScope(actor) } };
    case "DOCTOR": return { doctorId: actor.id };
    case "TA": return { sections: { some: { assistants: { some: { taId: actor.id } } } } };
    case "STUDENT":
      return { enrollments: { some: {
        studentTerm: { student: { userId: actor.id } }, status: { in: ["ENROLLED", "COMPLETED"] },
      } } };
  }
}

export function sectionScope(actor: Principal): Prisma.SectionWhereInput {
  if (actor.role === "TA") return { assistants: { some: { taId: actor.id } } };
  if (actor.role === "STUDENT") return { enrollments: { some: {
    studentTerm: { student: { userId: actor.id } }, status: { in: ["ENROLLED", "COMPLETED"] },
  } } };
  return { offering: offeringScope(actor) };
}
