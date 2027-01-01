import "dotenv/config";
import {setupTests} from "./setup-academic.mjs";
import {requestTests} from "./registration-requests.mjs";
import { cleanupMaterials } from "./material-storage.mjs";
import { materialTests } from "./materials.mjs";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import request from "supertest";
import { zipSync, strToU8 } from "fflate";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/client.js";
import { createApp } from "../dist/app.js";
import { seed } from "../prisma/seed.mjs";
import { localUrl } from "../prisma/local-db.mjs";
import { registrationTests } from "./registration.mjs";
import { academicApiTests } from "./academic-api.mjs";

const url = localUrl();
url.search = "";
const schema = "api_test_" + randomUUID().replaceAll("-", "");
const options = { connectionString: url.href, options: "-c search_path=" + schema };
const sql = new pg.Client(options);
const db = new PrismaClient({ adapter: new PrismaPg(options, { schema }) });
const mail = [];
const makeClient = () => request(createApp(db, async (to, purpose, code) => { mail.push({ to, purpose, code }); }));
const api = makeClient();
const base = "/api/v1";
const auth = base + "/auth";
const post = (path, data = {}) => api.post(auth + path).send(data);
const as = (session, path, method = "get") =>
  api[method](base + path).set("Authorization", "Bearer " + session.accessToken);

let created = false;
before(async () => {
  await sql.connect();
  await sql.query("CREATE SCHEMA " + schema);
  created = true;
  const dir = new URL("../prisma/migrations/", import.meta.url);
  const folders = (await readdir(dir)).filter(name => /^\d+_/.test(name)).sort();
  for (const folder of folders) {
    const migration = await readFile(new URL(folder + "/migration.sql", dir), "utf8");
    await sql.query(migration.replace('CREATE SCHEMA IF NOT EXISTS "public";', ""));
  }
  const [check] = await db.$queryRawUnsafe("SELECT current_schema() AS name");
  assert.equal(check.name, schema);
  assert.equal(await db.user.count(), 0);
  await seed(db);
});
after(async () => {
  await cleanupMaterials();
  await db.$disconnect();
  if (created) {
    await sql.query("ROLLBACK");
    await sql.query("DROP SCHEMA " + schema + " CASCADE");
  }
  await sql.end();
});

async function login(handle, password = process.env.HNU_DEMO_PASSWORD, client = api) {
  const result = await client.post(auth + "/login").send({ email: handle + "@hnu.test", password }).expect(200);
  assert.doesNotMatch(JSON.stringify(result.body), /passwordHash|tokenDigest|refreshToken/);
  const [header] = result.headers["set-cookie"];
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  return { ...result.body, cookie: header.split(";")[0] };
}

test("health, malformed inputs, request origin and unauthenticated access", async () => {
  await api.get("/health").expect(200, { status: "ok", database: "connected" });
  await api.get("/ready").expect(200, { status: "ok", database: "connected" });
  const draining = request(createApp(db, async () => {}, () => true));
  await draining.get("/live").expect(200, { status: "ok" });
  await draining.get("/ready").expect(503, { status: "unavailable" });
  const offline = request(createApp({ $queryRaw: async () => { throw Error("private connection detail"); } }, async () => {}));
  await offline.get("/ready").expect(503, { status: "unavailable" });
  await offline.get("/live").expect(200, { status: "ok" });
  await api.get(auth + "/me").expect(401);
  await api.get(base + "/offerings").expect(401);
  await post("/login", { email: "invalid" }).expect(400);
  await api.post(auth + "/refresh").type("form").send("x=y").expect(415);
  await post("/refresh").set("Origin", "https://untrusted.invalid").expect(403);
  await post("/refresh").set("Sec-Fetch-Site", "cross-site").expect(403);
  await api.get(auth+"/me").expect("Cache-Control", /private, no-store/).expect(401);
  await post("/refresh").expect(401);
  await post("/login", { email: "nour@hnu.test", password: "wrong" }).expect(401);
});

test("A stale tab cannot refresh as another user, and ending other devices preserves this session", async () => {
  const client = makeClient();
  const open = (name) => login(name,process.env.HNU_DEMO_PASSWORD,client);
  const a=await open("aly"), b=await open("aly"), c=await open("nour");
  const refresh=(s,id)=>client.post(auth+"/refresh").set("Cookie",s.cookie).send({expectedUserId:id});
  const mismatch=await refresh(c,a.user.id).expect(401);
  assert.equal(mismatch.headers["set-cookie"],undefined);
  await refresh(c,c.user.id).expect(200);
  await as(a,"/auth/sessions","delete").send({}).expect(204);
  await as(a,"/auth/sessions","delete").send({}).expect(204);
  await as(b,"/auth/me").expect(401);
  await refresh(b,b.user.id).expect(401);
  await as(c,"/auth/me").expect(200);
  const mine=await as(a,"/auth/sessions").expect(200);
  assert.equal(mine.body.data.length,1);
  assert.equal(mine.body.data[0].current,true);
  assert.equal(await db.auditEvent.count({where:{action:"logout_others",actorId:a.user.id}}),1);
});

test("signed access, refresh rotation, replay rejection and immediate revocation", async () => {
  const s = await login("NOUR");
  assert.equal(s.user.role, "DOCTOR");
  await as(s, "/auth/me").expect(200, { user: s.user });
  await as({ accessToken: s.accessToken + "x" }, "/auth/me").expect(401);
  await as({ accessToken: s.cookie.split("=")[1] }, "/auth/me").expect(401);
  const rotated = await post("/refresh").set("Cookie", s.cookie).expect(200);
  const freshCookie = rotated.headers["set-cookie"][0].split(";")[0];
  assert.ok(s.cookie !== freshCookie);
  await as(rotated.body, "/auth/me").expect(200);
  await post("/refresh").set("Cookie", s.cookie).expect(401);
  await post("/refresh").set("Cookie", freshCookie).expect(401);
  await as(rotated.body, "/auth/me").expect(401);
  assert.equal(await db.auditEvent.count({ where: { action: "refresh_reuse" } }), 1);
});

test("logout affects one device, logout-all invalidates all sessions", async () => {
  const a = await login("aly"), b = await login("aly"), c = await login("aly");
  await as(a, "/auth/logout", "post").send({}).expect(204);
  await as(a, "/auth/me").expect(401);
  await as(b, "/auth/me").expect(200);
  await as(c, "/auth/logout-all", "post").send({}).expect(204);
  await as(b, "/auth/me").expect(401);
  await post("/refresh").set("Cookie", c.cookie).expect(401);
});

test("admin roles, faculty boundaries, staff invitations and suspension", async () => {
  const root = await login("superadmin"), admin = await login("admin.eng"), cs = await login("admin.cs");
  const { data: faculties } = (await as(root, "/admin/faculties").expect(200)).body;
  assert.equal(faculties.length, 2);
  const [eng, computing] = faculties;
  const shared = (await as(admin, "/offerings").expect(200)).body.data.find(o => o.course.code === "MATH101");
  const roster = "/offerings/" + shared.id + "/roster";
  assert.equal((await as(root, roster).expect(200)).body.data.enrollments.length, 12);
  const localRows = (await as(admin, roster).expect(200)).body.data.enrollments;
  assert.equal(localRows.length, 10);
  assert.ok(localRows.every(r => r.studentTerm.student.studentNo.split("-")[1] === "01"));
  await as(cs, roster).expect(404);
  const users = (await as(admin, "/admin/users").expect(200)).body.data;
  assert.ok(users.length > 0 && users.every(u => (u.facultyId ?? u.student.currentProgram.facultyId) === eng.id));
  assert.doesNotMatch(JSON.stringify(users), /passwordHash|tokenDigest|refreshDigest/);
  await as(admin, "/admin/users/" + cs.user.id).expect(404);
  await as(admin, "/admin/faculties", "post").send({ code: "03", name: "Test" }).expect(403);
  const staff = { email: "new.staff@hnu.test", facultyId: eng.id, employeeNo: "TEST-11",
    nameEn: "Test Staff", nameAr: "عضو تجريبي", role: "TA" };
  const invite = data => as(admin, "/admin/staff", "post").send(data);
  await invite({ ...staff, facultyId: computing.id }).expect(403);
  await invite({ ...staff, programId: computing.programs[0].id }).expect(404);
  await invite({ ...staff, role: "FACULTY_ADMIN" }).expect(403);
  await invite({ ...staff, role: "SUPER_ADMIN" }).expect(400);
  await invite({ ...staff, email: "fake@example.org" }).expect(400);
  const invited = (await invite(staff).expect(201)).body.data;
  const setState = (id, state) => as(admin, "/admin/users/" + id + "/state", "patch")
    .send({ state, reason: "Test account lifecycle" });
  await setState(invited.id, "ACTIVE").expect(409);
  await setState(invited.id, "DISABLED").expect(200);
  await setState(invited.id, "INVITED").expect(200);
  await setState(cs.user.id, "DISABLED").expect(404);
  await setState(admin.user.id, "DISABLED").expect(403);
  const ta = await login("amr.ta");
  await setState(ta.user.id, "DISABLED").expect(200);
  await as(ta, "/auth/me").expect(401);
  await post("/refresh").set("Cookie", ta.cookie).expect(401);
  await setState(ta.user.id, "ACTIVE").expect(200);
  await as(ta, "/auth/me").expect(401);
});

test("admission numbering, concurrent creation, duplicate protection and atomic imports", async () => {
  const admin = await login("admin.eng");
  const [eng] = (await as(admin, "/admin/faculties").expect(200)).body.data;
  const programId = eng.programs.find(p => p.code === "03").id;
  const other = await db.program.findFirstOrThrow({ where: { facultyId: { not: eng.id } } });
  const input = { programId, email: "applicant@hnu.test", nameEn: "New Student", nameAr: "طالب جديد", admissionYear: 2026 };
  const admit = data => as(admin, "/admin/students", "post").send(data);
  await admit({ ...input, role: "SUPER_ADMIN" }).expect(400);
  await admit({ ...input, programId: other.id }).expect(404);
  const results = await Promise.all(["first", "second"].map(h => admit({ ...input, email: h + "@hnu.test" }).expect(201)));
  assert.equal(new Set(results.map(r => r.body.data.studentNo)).size, 2);
  const registered = (await admit(input).expect(201)).body.data;
  assert.match(registered.studentNo, /^2026-01-03-\d{5}$/);
  assert.equal((await admit(input).expect(200)).body.data.created, false);
  const fresh = { ...input, email: "imported@hnu.test" };
  const batch = data => as(admin, "/admin/students/import", "post").send(data);
  await batch([fresh, { ...input, nameEn: "Conflict" }]).expect(409);
  assert.equal(await db.user.count({ where: { email: fresh.email } }), 0);
  await batch([fresh, input]).expect(200);
  await as(admin, "/admin/students/import", "post")
    .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(Buffer.from("invalid")).expect(400);
});

test("activation requires an invitation and matching ID, password changes revoke every session", async () => {
  const admin = await login("admin.eng");
  const email = "activation@hnu.test";
  const [eng] = (await as(admin, "/admin/faculties").expect(200)).body.data;
  const { data } = (await as(admin, "/admin/students", "post").send({
    email, nameEn: "Demo Student", nameAr: "طالب تجريبي", programId: eng.programs[0].id, admissionYear: 2026,
  }).expect(201)).body;
  const sent = mail.length;
  const failed = await post("/activation/request", { email, universityId: "wrong" }).expect(202);
  assert.equal(mail.length, sent);
  const good = await post("/activation/request", { email, universityId: data.studentNo }).expect(202);
  assert.deepEqual(failed.body, good.body);
  const { code, to, purpose } = mail.at(-1);
  assert.equal(to, email);
  assert.equal(purpose, "ACTIVATION");
  assert.match(code, /^\d{8}$/);
  const u = await db.user.findUniqueOrThrow({ where: { email } });
  assert.ok(u.tokenDigest && u.tokenDigest !== code && !u.passwordHash);
  const password = randomUUID(), next = randomUUID(), last = randomUUID();
  await post("/password/reset", { email, code, password }).expect(400);
  await post("/activation/confirm", { email, code, password }).expect(204);
  await post("/activation/confirm", { email, code, password }).expect(400);
  const first = await login("activation", password);
  assert.equal(first.user.student.studentNo, data.studentNo);
  await as(first, "/auth/password/change", "post").send({ currentPassword: "bad", password: next }).expect(401);
  await as(first, "/auth/password/change", "post").send({ currentPassword: password, password: next }).expect(204);
  await as(first, "/auth/me").expect(401);
  const second = await login("activation", next);
  const third = await login("activation", next);
  await post("/password/forgot", { email }).expect(202);
  const reset = { email, code: mail.at(-1).code, password: last };
  assert.equal(mail.at(-1).purpose, "PASSWORD_RESET");
  await post("/password/reset", reset).expect(204);
  await post("/password/reset", reset).expect(400);
  await as(second, "/auth/me").expect(401);
  await post("/refresh").set("Cookie", third.cookie).expect(401);
  await post("/login", { email, password: next }).expect(401);
  await login("activation", last);
  const saved = await db.user.findUniqueOrThrow({ where: { email } });
  assert.equal(saved.tokenDigest, null);
  assert.ok(saved.passwordHash.startsWith("scrypt-v2$") && !saved.passwordHash.includes(last));
});

test("expired codes fail and issuance is limited per normalized address", async () => {
  const email = "rana@hnu.test";
  await post("/password/forgot", { email }).expect(202);
  const { code } = mail.at(-1);
  await db.user.update({ where: { email }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
  await post("/password/reset", { email, code, password: randomUUID() }).expect(400);
  await post("/password/forgot", { email }).expect(202);
  await post("/password/forgot", { email }).expect(202);
  const limited = await post("/password/forgot", { email: email.toUpperCase() }).expect(429);
  assert.equal(limited.body.code, "RATE_LIMITED");
});

test("a doctor publishes only in owned offerings, advising depends on assignment", async () => {
  const nour = await login("nour"), aly = await login("aly"), ta = await login("hana.ta");
  const offerings = (await as(nour, "/offerings").expect(200)).body.data;
  const course = offerings.find(o => o.course.code === "CSE101" && o.state === "OPEN");
  assert.equal(course.sections.length, 2);
  const path = "/offerings/" + course.id;
  assert.equal((await as(nour, path + "/roster").expect(200)).body.data.enrollments.length, 4);
  await as(aly, path + "/roster").expect(404);
  const postBody = { kind: "ANNOUNCEMENT", title: "Test", body: "Announcement for this offering" };
  await as(aly, path + "/posts", "post").send(postBody).expect(404);
  await as(ta, path + "/posts", "post").send(postBody).expect(409);
  const postId = (await as(nour, path + "/posts", "post").send(postBody).expect(201)).body.data.id;
  assert.ok((await as(ta, path + "/posts").expect(200)).body.data.posts.some(p => p.id === postId));
  assert.equal((await as(nour, "/advising/requests").expect(200)).body.data.length, 1);
  assert.equal((await as(aly, "/advising/requests").expect(200)).body.data.length, 0);
  await as(ta, "/advising/requests").expect(403);
  await as(nour, "/admin/users").expect(403);
});

test("TA reads and marks only assigned section, even when both sections share an offering", async () => {
  const hana = await login("hana.ta"), amr = await login("amr.ta");
  const [offering] = (await as(hana, "/offerings").expect(200)).body.data;
  assert.deepEqual(offering.sections.map(s => s.sectionCode), ["1"]);
  const roster = "/offerings/" + offering.id + "/roster";
  const own = (await as(hana, roster).expect(200)).body.data.enrollments;
  const other = (await as(amr, roster).expect(200)).body.data.enrollments;
  assert.equal(own.length, 2);
  assert.ok(own.every(e => e.sectionId === offering.sections[0].id));
  await as(hana, "/sections/" + other[0].sectionId + "/roster").expect(404);
  const [lab] = (await as(hana, "/meetings").expect(200)).body.data;
  const [wrongLab] = (await as(amr, "/meetings").expect(200)).body.data;
  const mark = (meeting, row) => as(hana, "/meetings/" + meeting.id + "/attendance", "put")
    .send({ heldOn: "2026-09-23", enrollmentId: row.id, mark: "LATE" });
  await mark(wrongLab, other[0]).expect(404);
  await mark(lab, other[0]).expect(404);
  const updated = (await mark(lab, own[0]).expect(200)).body.data;
  assert.equal(updated.markedBy, hana.user.id);
  assert.equal(updated.mark, "LATE");
});

test("students get only their records, published grades and enrolled content", async () => {
  const student = await login("2025-01-03-00001");
  const rows = (await as(student, "/me/enrollments?userId=" + randomUUID()).expect(200)).body.data;
  const expected = await db.enrollment.findMany({ where: { studentTerm: { studentId: student.user.student.id } } });
  assert.deepEqual(rows.map(e => e.id).sort(), expected.map(e => e.id).sort());
  assert.deepEqual(rows.filter(r => r.band).map(r => r.band.code).sort(), ["B+", "F"]);
  assert.ok(rows.filter(r => !r.publishedAt).every(r => r.percentage === null && r.band === null));
  await as(student, "/admin/users").expect(403);
  await as(student, "/offerings/" + rows[0].offeringId + "/roster").expect(403);
  await as(student, "/meetings").expect(403);
  const waiting = await login("2026-02-01-00002");
  const list = (await as(waiting, "/me/enrollments").expect(200)).body.data;
  const pending = list.find(e => e.status === "WAITLISTED");
  await as(waiting, "/offerings/" + pending.offeringId + "/posts").expect(404);
});

test("admin can import a real worksheet with the agreed five headers", async () => {
  const admin = await login("admin.eng");
  const [eng] = (await as(admin, "/admin/faculties").expect(200)).body.data;
  const headers = ["email", "nameEn", "nameAr", "programId", "admissionYear"];
  const values = ["workbook@hnu.test", "Sample", "تجربة", eng.programs[0].id, 2026];
  const rows = [headers, values].map((row, i) => '<row r="' + (i+1) + '">' + row.map((v, j) => {
    const start = '<c r="' + "ABCDE"[j] + (i+1) + '"';
    return start + (typeof v === "number" ? '><v>' + v + '</v>' : ' t="inlineStr"><is><t>' + v + '</t></is>') + '</c>';
  }).join("") + '</row>').join("");
  const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const book = zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns="' + ns + '" xmlns:r="' + rel + '"><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + rel + '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8('<worksheet xmlns="' + ns + '"><sheetData>' + rows + '</sheetData></worksheet>'),
  });
  const upload = bytes => as(admin, "/admin/students/import", "post")
    .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(Buffer.from(bytes));
  const result = await upload(book).expect(200);
  assert.equal(result.body.data[0].email, values[0]);
  assert.equal(result.body.data[0].created, true);
  await upload(zipSync({ "xl/workbook.xml": new Uint8Array(4 * 1024 * 1024 + 1) })).expect(413);
});

test("SMTP activation reaches only the local Mailpit inbox", {
  skip: process.env.TEST_MAILPIT !== "1",
}, async () => {
  const { config } = await import("../dist/config.js");
  assert.equal(config.SMTP_HOST, "127.0.0.1");
  assert.ok([3025, 13025].includes(config.SMTP_PORT), "Use the documented local Mailpit SMTP ports.");
  assert.ok(!config.SMTP_USER && !config.SMTP_PASSWORD);
  const smtpApi = request(createApp(db));
  const email = randomUUID() + "@hnu.test";
  const admin = await login("admin.eng");
  const staff = { email, employeeNo: "LOCAL-MAIL", nameAr: "تجربة", nameEn: "Local Mail", role: "TA", facultyId: admin.user.facultyId };
  await as(admin, "/admin/staff", "post").send(staff).expect(201);
  await smtpApi.post(auth + "/activation/request").send({ email, universityId: staff.employeeNo }).expect(202);
  const inbox = "http://127.0.0.1:" + (process.env.MAILPIT_HTTP_PORT || "8025") + "/api/v1";
  const { messages } = await (await fetch(inbox + "/messages")).json();
  const message = messages.find(m => m.To.some(recipient => recipient.Address === email));
  assert.ok(message);
  const { Text } = await (await fetch(inbox + "/message/" + message.ID)).json();
  const code = Text.match(/\b\d{8}\b/)?.[0];
  assert.ok(code);
  await smtpApi.post(auth + "/activation/confirm").send({ email, code, password: randomUUID() }).expect(204);
});

// Keep independent HTTP suites from sharing a single simulated IP's login quota.
const academicApi = makeClient();
academicApiTests({ api: academicApi, db, login: handle => login(handle, undefined, academicApi) });
const studentApi = makeClient();
registrationTests({
  db, sql,
  as: (session, path) => studentApi.get(base + path).set("Authorization", "Bearer " + session.accessToken),
  login: handle => login(handle, undefined, studentApi),
});
const materialsApi = makeClient();
materialTests({ api: materialsApi, db, sql, login: handle => login(handle, undefined, materialsApi) });

test("admin overview, paged search, transitions and import preview respect the actor's faculty", async () => {
  const client = makeClient();
  const sign = handle => login(handle, undefined, client);
  const [root, eng, cs, doctor, student] = await Promise.all(["superadmin","admin.eng","admin.cs","nour","2026-01-03-00001"].map(sign));
  const admin = (s, path, method="get") => client[method](base + "/admin" + path).set("Authorization", "Bearer " + s.accessToken);
  for (const s of [doctor, student]) {
    await admin(s, "/overview").expect(403);
    await admin(s, "/students/import/preview", "post").send([]).expect(403);
  }
  const read = async (s,path) => (await admin(s,path).expect(200)).body;
  const summary = (await read(eng,"/overview")).data;
  assert.equal(summary.roles.SUPER_ADMIN,0);
  assert.ok(summary.latest.every(u=>(u.facultyId??u.student?.currentProgram.facultyId)===eng.user.facultyId));
  assert.equal(Object.values(summary.states).reduce((a,b)=>a+b,0),(await read(eng,"/users?limit=1")).total);
  assert.equal(summary.roles.STUDENT,(await read(eng,"/users?role=STUDENT")).total);
  assert.equal((await read(eng,"/users?role=TEACHING")).total,summary.roles.DOCTOR+summary.roles.TA);
  assert.ok((await read(root,"/users?limit=1&offset=1")).total>summary.latest.length);
  assert.equal((await read(root,"/users?limit=1&offset=1")).data.length,1);
  assert.equal((await read(eng,"/users?q="+encodeURIComponent("فرح أشرف"))).data[0].id,student.user.id);
  assert.equal((await read(eng,"/users?q=2026-01-03-00001")).data[0].id,student.user.id);
  assert.equal((await read(eng,"/users?q=admin.cs")).total,0);
  await admin(eng,"/users?facultyId="+cs.user.facultyId).expect(403);
  const profile = (await read(eng,"/users/"+eng.user.id)).data;
  assert.equal(profile.nextState,null);
  assert.equal((await read(root,"/users/"+eng.user.id)).data.nextState,"DISABLED");
  assert.equal((await read(eng,"/users/"+doctor.user.id)).data.nextState,"DISABLED");
  assert.doesNotMatch(JSON.stringify([summary,profile]),/passwordHash|tokenDigest|refreshDigest|verifiedAt/);
  const programId=(await read(cs,"/faculties")).data[0].programs[0].id;
  const item={nameEn:"Bulk Student",nameAr:"طالب",email:"scope.preview@hnu.test",programId,admissionYear:2026};
  const preview=(actor,rows)=>admin(actor,"/students/import/preview","post").send(rows);
  await preview(eng,[item]).expect(400);
  await preview(root,[item,item]).expect(400);
  await preview(cs,[item]).expect(200,{data:[item]});
  assert.equal(await db.user.count({where:{email:item.email}}),0);
});
const setupApi=makeClient();
setupTests({db,api:setupApi,login:handle=>login(handle,undefined,setupApi)});
const requestApi=makeClient();
requestTests({db,api:requestApi,login:handle=>login(handle,undefined,requestApi)});
import { teachingTests } from "./teaching.mjs";
const teachingApi=makeClient();
teachingTests({db,api:teachingApi,login:handle=>login(handle,undefined,teachingApi)});
import { aiTests } from "./ai-grading.mjs";
import { fixtureGrader } from "./grading-fixture.mjs";
const grader = fixtureGrader();
const aiApp = createApp(db, async (to, purpose, code) => { mail.push({ to, purpose, code }); });
aiApp.locals.grading = grader;
const aiApi = request(aiApp);
aiTests({ db, grader, api:aiApi, login:handle => login(handle, undefined, aiApi) });
import { batchTests } from "./batch-grading.mjs";
const batchApi=makeClient();
batchTests({db,api:batchApi,login:handle=>login(handle,undefined,batchApi)});
import {resultTests} from "./results.mjs";
const resultApi=makeClient();
resultTests({db,api:resultApi,login:handle=>login(handle,undefined,resultApi)});
