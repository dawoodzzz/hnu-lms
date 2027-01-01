import {teaching} from "../teaching/routes.ts";
import {results} from "../results/routes.ts";
import {queuePositions} from "../registration/common.ts";
import {studentRegistration} from "../registration/changes.ts";
import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.ts";
import { type Database } from "../../db.ts";
import { pagination, uuid } from "../../http.ts";
import { allow, facultyScope, offeringScope, sectionScope, type Principal } from "../auth/access.ts";
import { myTerms, registrationPreview } from "../registration/preview.ts";
import { submitRequest } from "../registration/requests.ts";
import { studentSchedule, campusTime } from "./schedule.ts";
import type { EnrollmentItem, OfferingItem } from "../../contracts/api.ts";
import { coursePosts, teachingWeeks } from "./posts.ts";

const termFilter = z.object({ termId: uuid.optional() });
const termSelect = { id: true, season: true, startYear: true } as const;
const courseSelect = { code: true, titleEn: true, titleAr: true } as const;

// A shared course may contain students from another faculty. Teaching assignments
// cover those students, but a faculty administrator's directory does not.
function rosterScope(actor: Principal): Prisma.EnrollmentWhereInput {
  return {
    status: { in: ["ENROLLED", "COMPLETED"] },
    ...(actor.role === "FACULTY_ADMIN"
      ? { studentTerm: { student: { currentProgram: { facultyId: facultyScope(actor) } } } } : {}),
    ...(actor.role === "TA" ? { section: { is: sectionScope(actor) } } : {}),
  };
}

const rosterSelect = {
  id: true, sectionId: true, status: true,
  studentTerm: { select: { student: { select: {
    studentNo: true, user: { select: { nameEn: true, nameAr: true, email: true } },
  } } } },
} satisfies Prisma.EnrollmentSelect;

export function academics(db: Database) {
  const r = Router();
  const rosterRoles = allow("SUPER_ADMIN", "FACULTY_ADMIN", "DOCTOR", "TA");
  r.get("/offerings", async (req, res) => {
    const { termId } = termFilter.parse(req.query);
    const scope = offeringScope(req.actor);
    const rows = await db.offering.findMany({
      // Intersect filters so a faculty admin's facultyTerm scope is never overwritten.
      where: termId ? { AND: [scope, { facultyTerm: { termId } }] } : scope,
      orderBy: { id: "asc" }, ...pagination.parse(req.query),
      select: {
        id: true, code: true, state: true, course: { select: courseSelect },
        facultyTerm: { select: { faculty: { select: {id:true, name:true} }, term: { select: { ...termSelect, startsOn: true, endsOn: true } } } },
        doctor: { select: { nameEn: true } },
        sections: { where: sectionScope(req.actor), select: { id: true, groupCode: true, sectionCode: true } },
      },
    });
    const data: OfferingItem[] = rows.map(row => {
      const { startsOn, endsOn, ...term } = row.facultyTerm.term;
      const faculty = req.actor.role === "SUPER_ADMIN" || req.actor.role === "FACULTY_ADMIN"
        ? row.facultyTerm.faculty : undefined;
      return { ...row, termId: term.id, facultyTerm: { term }, faculty, teachingWeeks: teachingWeeks(startsOn, endsOn) };
    });
    res.json({ data });
  });

  r.get("/offerings/:id/roster", rosterRoles, async (req, res) => {
    const id = uuid.parse(req.params.id);
    const data = await db.offering.findFirstOrThrow({
      where: { ...offeringScope(req.actor), id },
      select: { id: true, enrollments: {
        where: rosterScope(req.actor),
        select: rosterSelect, orderBy: { id: "asc" }, ...pagination.parse(req.query),
      } },
    });
    res.json({ data });
  });

  r.get("/sections/:id/roster", rosterRoles, async (req, res) => {
    const data = await db.section.findFirstOrThrow({
      where: { ...sectionScope(req.actor), id: uuid.parse(req.params.id) },
      select: { id: true, sectionCode: true, enrollments: {
        where: rosterScope(req.actor),
        select: rosterSelect, ...pagination.parse(req.query), orderBy: { id: "asc" },
      } },
    });
    res.json({ data });
  });

  r.get("/me/prior-attempts",allow("STUDENT"),async(req,res)=>{
    const data=await db.priorAttempt.findMany({where:{student:{userId:req.actor.id},publishedAt:{lte:new Date()}},
      orderBy:[{startYear:"desc"},{season:"desc"},{sourcePage:"asc"}],
      select:{id:true,startYear:true,season:true,sourceCode:true,sourcePage:true,credits:true,percentage:true,publishedAt:true,
      band:{select:{code:true,version:true}},course:{select:{code:true,titleEn:true}},batch:{select:{version:true}}}});
    res.json({data});
  });
  r.get("/me/terms", allow("STUDENT"), async (req, res) => {
    res.json({ data: await myTerms(db, req.actor.id) });
  });
  r.get("/me/schedule", allow("STUDENT"), async (req, res) => {
    const { termId } = z.strictObject({ termId: uuid }).parse(req.query);
    res.json({ data: await studentSchedule(db, req.actor.id, termId) });
  });
  r.get("/me/registration-preview", allow("STUDENT"), async (req, res) => {
    const { termId, offeringId } = z.strictObject({ termId: uuid, offeringId: uuid.optional() }).parse(req.query);
    res.json({ data: await registrationPreview(db, req.actor.id, termId, offeringId) });
  });

  r.use("/me/registration-requests", allow("STUDENT"),studentRegistration(db));
  r.post("/me/registration-requests", allow("STUDENT"), async (req, res) => {
    res.status(201).json({data: await submitRequest(db,req.actor.id,req.body)});
  });
  r.get("/me/enrollments", allow("STUDENT"), async (req, res) => {
    const { termId } = termFilter.parse(req.query);
    const rows = await db.enrollment.findMany({
      where: { studentTerm: { student: { userId: req.actor.id }, termId } },
      orderBy: [{ requestedAt: "desc" }, { id: "asc" }], ...pagination.parse(req.query),
      select: { id: true, status: true, credits: true, offeringId: true, sectionId: true,
        course: { select: courseSelect }, decisionNote: true, requestedAt:true, reviewedAt:true,
        changes:{orderBy:{createdAt:"desc"},select:{id:true,kind:true,status:true,reason:true,decisionNote:true}},
        offering:{select:{code:true}},
        studentTerm: { select: { term: { select: termSelect } } },
        publishedAt: true, percentage: true, band: { select: { code: true, points: true } },
      },
    });
    const now = new Date();
    const positions=await queuePositions(db,rows.filter(r=>r.status==="WAITLISTED").map(r=>r.id));
    const data: EnrollmentItem[] = rows.map(row => {
      const published = row.publishedAt && row.publishedAt <= now ? row.publishedAt : null;
      return {
        ...row, queuePosition:positions.get(row.id),termId: row.studentTerm.term.id, credits: row.credits.toNumber(),
        requestedAt:row.requestedAt.toISOString(),reviewedAt:row.reviewedAt?.toISOString()??null,
        publishedAt: published?.toISOString() ?? null,
        percentage: published ? row.percentage?.toNumber() ?? null : null,
        band: published && row.band ? { code: row.band.code, points: row.band.points.toNumber() } : null,
      };
    });
    res.json({ data });
  });

  r.get("/advising/requests", allow("DOCTOR", "FACULTY_ADMIN", "SUPER_ADMIN"), async (req, res) => {
    const data = await db.enrollment.findMany({
      where: { status: "PENDING_REVIEW", ...(req.actor.role==="DOCTOR"?{exceptionReason:{not:null}}:{}), studentTerm: {
        advisorId: req.actor.role === "DOCTOR" ? req.actor.id : undefined,
        facultyTerm: { facultyId: facultyScope(req.actor) },
        ...(req.actor.role === "FACULTY_ADMIN"
          ? { student: { currentProgram: { facultyId: facultyScope(req.actor) } } } : {}),
      } },
      select: { ...rosterSelect, requestedAt: true, exceptionReason: true, course: { select: { code: true, titleEn: true } },
        offering: { select: { code: true, facultyTerm: { select: { term: { select: termSelect } } } } } },
      ...pagination.parse(req.query), orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    });
    res.json({ data });
  });

  r.use(coursePosts(db));

  r.get("/meetings", allow("DOCTOR", "TA"), async (req, res) => {
    const where = req.actor.role === "TA" ? { section: { is: sectionScope(req.actor) } }
      : { offering: { doctorId: req.actor.id } };
    const rows = await db.meeting.findMany({ where, orderBy: { id: "asc" }, ...pagination.parse(req.query) });
    const data = rows.map(m => ({ ...m, startsAt: campusTime(m.startsAt), endsAt: campusTime(m.endsAt) }));
    res.json({ data });
  });
  r.use(teaching(db));
  r.use("/results",results(db));
  return r;
}
