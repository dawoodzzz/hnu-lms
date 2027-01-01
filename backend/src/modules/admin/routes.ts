import { gradingSettings } from "./grading.ts";
import { scan } from "../../scanner.ts";
import express, { Router } from "express";
import { z } from "zod";
import type { Prisma, Program } from "../../generated/prisma/client.ts";
import { audit, type Database } from "../../db.ts";
import { ApiError, forbidden, notFound, pagination, uuid } from "../../http.ts";
import { allow, facultyScope, identity, type Principal } from "../auth/access.ts";
import { admit, admission, batch, names, spreadsheet } from "./admissions.ts";
import { domains } from "../../config.ts";
import { academicAdmin } from "./academic/routes.ts";
import { registrationAdmin } from "../registration/requests.ts";
import type { AdminOverview, Role, UserProfile } from "../../contracts/api.ts";

const directory = { ...identity, createdAt: true } as const;
const filters = z.object({
  role: z.enum(["SUPER_ADMIN","FACULTY_ADMIN","DOCTOR","TA","STUDENT","TEACHING"]).optional(),
  state: z.enum(["ACTIVE","INVITED","DISABLED"]).optional(),
  q: z.string().trim().max(254).optional(), facultyId: uuid.optional(), programId: uuid.optional(),
});
function canManage(actor: Principal, target: { id: string; role: Role }) {
  return target.id !== actor.id && target.role !== "SUPER_ADMIN" &&
    (target.role !== "FACULTY_ADMIN" || actor.role === "SUPER_ADMIN");
}
function restoreState(verifiedAt: Date | null): UserProfile["state"] {
  return verifiedAt ? "ACTIVE" : "INVITED";
}

function userScope(actor: Principal): Prisma.UserWhereInput {
  if (actor.role === "SUPER_ADMIN") return {};
  const facultyId = facultyScope(actor);
  return { OR: [{ facultyId }, { student: { currentProgram: { facultyId } } }] };
}

const staff = z.strictObject({ ...names, role: z.enum(["DOCTOR", "TA", "FACULTY_ADMIN"]),
  facultyId: uuid, programId: uuid.optional(), employeeNo: z.string().trim().min(1).max(64) });
const code = z.string().regex(/^(0[1-9]|[1-9][0-9])$/);
const name = z.string().trim().min(1).max(140);

function programResponse(program: Program) {
  return { ...program, graduationCredits: program.graduationCredits.toNumber(),
    electiveCredits: program.electiveCredits.toNumber() };
}

export function administration(db: Database) {
  const r = Router();
  r.use(allow("SUPER_ADMIN", "FACULTY_ADMIN"));
  gradingSettings(r,db);
  r.use("/academic", academicAdmin(db));
  r.use("/registration-requests", registrationAdmin(db));
  r.patch("/faculties/:id",allow("SUPER_ADMIN"),async (req,res)=>{
    const id=uuid.parse(req.params.id);
    const input=z.strictObject({name,unitLabel:z.enum(["PROGRAM","DEPARTMENT"])}).parse(req.body);
    const data=await db.$transaction(async tx=>{
      const row=await tx.faculty.update({where:{id},data:input});
      await audit(tx,req.actor.id,"edit_faculty",id,"faculty");
      return row;
    });
    res.json({data});
  });
  r.patch("/programs/:id",async(req,res)=>{
    const id=uuid.parse(req.params.id);
    const input=z.strictObject({name,graduationCredits:z.number().positive().max(9999),electiveCredits:z.number().min(0).max(9999)})
      .refine(v=>v.electiveCredits<=v.graduationCredits).parse(req.body);
    const data=await db.$transaction(async tx=>{
      const row=await tx.program.update({where:{id,facultyId:facultyScope(req.actor)},data:input});
      await audit(tx,req.actor.id,"edit_program",id,"program");
      return programResponse(row);
    });
    res.json({data});
  });
  r.patch("/users/:id/profile",async(req,res)=>{
    const id=uuid.parse(req.params.id);
    const input=z.strictObject({nameEn:name,nameAr:name,programId:uuid.nullable().optional()}).parse(req.body);
    const data=await db.$transaction(async tx=>{
      const target=await tx.user.findFirstOrThrow({where:{id,...userScope(req.actor)},select:identity});
      if(!canManage(req.actor,target))throw forbidden();
      if(input.programId!==undefined){
        if(!target.facultyId||!["DOCTOR","TA"].includes(target.role))throw forbidden();
        if(input.programId)await tx.program.findFirstOrThrow({where:{id:input.programId,facultyId:target.facultyId,active:true}});
      }
      const row=await tx.user.update({where:{id},data:input,select:identity});
      await audit(tx,req.actor.id,"edit_profile",id);
      return row;
    });
    res.json({data});
  });
  r.get("/overview", async (req, res) => {
    const where = userScope(req.actor);
    const counts = db.user.groupBy({ by: ["state", "role"], where, _count: true });
    const [groups, latest] = await db.$transaction([
      counts,
      db.user.findMany({ where, select: directory, take: 5, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    ]);
    const roles: AdminOverview["roles"] = { SUPER_ADMIN: 0, FACULTY_ADMIN: 0, DOCTOR: 0, TA: 0, STUDENT: 0 };
    const states = { ACTIVE: 0, INVITED: 0, DISABLED: 0 };
    for (const group of groups) {
      roles[group.role] += group._count;
      states[group.state] += group._count;
    }
    res.json({ data: { roles, states, latest, emailDomains: [...domains] } });
  });
  r.get("/faculties", async (req, res) => {
    const data = await db.faculty.findMany({
      where: { id: facultyScope(req.actor) }, orderBy: { code: "asc" },
      include: { programs: { orderBy: { code: "asc" }, include: { _count: { select: { currentStudents: true } } } } },
    });
    res.json({ data: data.map(faculty => ({ ...faculty, programs: faculty.programs.map(({ _count, ...program }) =>
      ({ ...programResponse(program), studentCount: _count.currentStudents })) })) });
  });

  r.post("/faculties", allow("SUPER_ADMIN"), async (req, res) => {
    const input = z.strictObject({ code, name, unitLabel: z.enum(["PROGRAM", "DEPARTMENT"]).optional() }).parse(req.body);
    const data = await db.$transaction(async tx => {
      const faculty = await tx.faculty.create({ data: input });
      await audit(tx, req.actor.id, "create_faculty", faculty.id, "faculty");
      return faculty;
    });
    res.status(201).json({ data });
  });

  r.post("/programs", async (req, res) => {
    const input = z.strictObject({ facultyId: uuid, code, name,
      graduationCredits: z.number().positive().max(9999), electiveCredits: z.number().min(0).max(9999),
    }).refine(v => v.electiveCredits <= v.graduationCredits).parse(req.body);
    facultyScope(req.actor, input.facultyId);
    const data = await db.$transaction(async tx => {
      await tx.faculty.findFirstOrThrow({ where: { id: input.facultyId, active: true } });
      const program = await tx.program.create({ data: input });
      await audit(tx, req.actor.id, "create_program", program.id, "program");
      return program;
    });
    res.status(201).json({ data: programResponse(data) });
  });

  r.get("/users", async (req, res) => {
    const { role, state, q, programId, facultyId } = filters.parse(req.query);
    const AND: Prisma.UserWhereInput[] = [userScope(req.actor), { role: role === "TEACHING" ? {in:["DOCTOR","TA"]} : role, state }];
    if (facultyId) {
      facultyScope(req.actor, facultyId);
      AND.push({ OR: [{facultyId}, {student:{currentProgram:{facultyId}}}] });
    }
    if (programId) AND.push({ OR: [{programId}, { student: {currentProgramId: programId} }] });
    if (q) {
      const search = { contains: q.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
      AND.push({ OR: [{nameEn: search}, {nameAr: search}, {email: search}, {employeeNo: search}, {student:{studentNo: search}}] });
    }
    const where = { AND };
    const [data, total] = await db.$transaction([
      db.user.findMany({ where, select: directory, orderBy: { email: "asc" }, ...pagination.parse(req.query) }),
      db.user.count({ where }),
    ]);
    res.json({ data, total });
  });
  r.get("/users/:id", async (req, res) => {
    const { verifiedAt, ...data } = await db.user.findFirstOrThrow({
      where: { ...userScope(req.actor), id: uuid.parse(req.params.id) }, select: { ...directory, verifiedAt: true },
    });
    const nextState = !canManage(req.actor, data) ? null :
      data.state === "DISABLED" ? restoreState(verifiedAt) : "DISABLED";
    res.json({ data: { ...data, nextState } });
  });
  r.post("/staff", async (req, res) => {
    const input = staff.parse(req.body);
    if (input.role === "FACULTY_ADMIN" && req.actor.role !== "SUPER_ADMIN") throw forbidden();
    facultyScope(req.actor, input.facultyId);
    const data = await db.$transaction(async tx => {
      await tx.faculty.findFirstOrThrow({ where: { id: input.facultyId, active: true } });
      if (input.programId) await tx.program.findFirstOrThrow({
        where: { id: input.programId, facultyId: input.facultyId, active: true },
      });
      const user = await tx.user.create({ data: input, select: identity });
      await audit(tx, req.actor.id, "invite_staff", user.id);
      return user;
    });
    res.status(201).json({ data });
  });

  r.patch("/users/:id/state", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z.strictObject({
      state: z.enum(["ACTIVE", "INVITED", "DISABLED"]), reason: z.string().trim().min(1).max(250),
    }).parse(req.body);
    const data = await db.$transaction(async tx => {
      const user = await tx.user.findFirst({
        where: { id, ...userScope(req.actor) }, select: { verifiedAt: true, role: true, state: true },
      });
      if (!user) throw notFound();
      if (!canManage(req.actor, { id, role: user.role })) throw forbidden();
      if (input.state === "ACTIVE" && !user.verifiedAt) {
        throw new ApiError(409, "An unverified account must complete activation.");
      }
      if (input.state === "INVITED" && user.verifiedAt) {
        throw new ApiError(409, "A verified account cannot return to invitation.");
      }
      const updated = await tx.user.update({
        where: { id, state: user.state },
        data: { state: input.state, tokenDigest: null, tokenExpiresAt: null, tokenPurpose: null }, select: identity,
      });
      await tx.authSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(tx, req.actor.id, "account_" + input.state.toLowerCase(), id, "user", input.reason);
      return updated;
    });
    res.json({ data });
  });

  r.post("/students", async (req, res) => {
    const [data] = await admit(db, req.actor, [admission.parse(req.body)]);
    res.status(data?.created ? 201 : 200).json({ data });
  });
  const workbook = express.raw({ type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", limit: "512kb" });
  r.post("/students/import/preview", workbook, async (req, res) => {
    const rows = Buffer.isBuffer(req.body) ? (await scan(req.body), await spreadsheet(req.body)) : batch.parse(req.body);
    const ids = [...new Set(rows.map(row => row.programId))];
    const count = await db.program.count({ where: { id: { in: ids }, facultyId: facultyScope(req.actor),
      active: true, faculty: { active: true } } });
    if (count !== ids.length) throw new ApiError(400, "Choose active programs from your faculty list.");
    if (new Set(rows.map(row => row.email)).size !== rows.length) throw new ApiError(400, "Remove duplicate email addresses before importing.");
    res.json({ data: rows });
  });
  r.post("/students/import", workbook,
    async (req, res) => {
      const inputs = Buffer.isBuffer(req.body) ? (await scan(req.body), await spreadsheet(req.body)) : batch.parse(req.body);
      const data = await admit(db, req.actor, inputs);
      res.json({ data });
    });
  return r;
}
