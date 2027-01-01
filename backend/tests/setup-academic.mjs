import { test } from "node:test";
import assert from "node:assert/strict";

export function setupTests({ db, api, login }) {
  test("Record editors preserve identifiers and respect the faculty and account boundaries", async () => {
    const [root, eng, cs, doctor] = await Promise.all(
      ["superadmin", "admin.eng", "admin.cs", "nour"].map(login),
    );
    const update = (s, path, body, status) =>
      api
        .patch("/api/v1/admin/" + path)
        .set("Authorization", "Bearer " + s.accessToken)
        .send(body)
        .expect(status);
    const facultyId = eng.user.facultyId;
    const faculty = await db.faculty.findUniqueOrThrow({ where: { id: facultyId } });
    const program = await db.program.findFirstOrThrow({ where: { facultyId, active: true } });
    const record = { name: faculty.name, unitLabel: faculty.unitLabel };
    await update(eng, "faculties/" + facultyId, record, 403);
    await update(root, "faculties/" + facultyId, record, 200);
    const data = {
      name: program.name,
      graduationCredits: Number(program.graduationCredits),
      electiveCredits: Number(program.electiveCredits),
    };
    await update(cs, "programs/" + program.id, data, 404);
    await update(eng, "programs/" + program.id, data, 200);
    const path = "users/" + doctor.user.id + "/profile";
    const names = { nameEn: "Updated faculty member", nameAr: doctor.user.nameAr };
    await update(cs, path, names, 404);
    await update(eng, "users/" + eng.user.id + "/profile", names, 403);
    await update(eng, path, { ...names, programId: program.id }, 200);
    const changed = await db.user.findUniqueOrThrow({ where: { id: doctor.user.id } });
    assert.equal(changed.nameEn, names.nameEn);
    assert.equal(changed.email, doctor.user.email);
    assert.equal(changed.programId, program.id);
    await update(root, path, { ...names, nameEn: doctor.user.nameEn, programId: doctor.user.programId }, 200);
  });
  test("Academic setup from calendar to roster, conflicts, archive and cross-faculty permissions", async () => {
    const [root, eng, cs, prof, student] = await Promise.all(
      ["superadmin", "admin.eng", "admin.cs", "nour", "2025-01-03-00001"].map(login),
    );
    const url = "/api/v1/admin/academic";
    const call = (s, method, path) => api[method](path).set("Authorization", "Bearer " + s.accessToken);
    const read = async (s, termId = "", facultyId = eng.user.facultyId) =>
      (
        await call(s, "get", url + "?facultyId=" + facultyId + (termId ? "&termId=" + termId : "")).expect(
          200,
        )
      ).body.data;
    const save = async (action, body, status = 200, s = eng, facultyId = eng.user.facultyId) => {
      const r = await call(s, "post", url + "/" + action + "?facultyId=" + facultyId).send(body);
      assert.equal(r.status, status, action + ": " + JSON.stringify(r.body));
      return r.body.data?.id;
    };
    const info = await read(eng);
    const { currentProgramId: programId, id: studentId } = student.user.student;
    const doctorId = prof.user.id;
    const taId = info.staff.find((u) => u.role === "TA" && u.state === "ACTIVE").id;
    const year = new Date().getUTCFullYear() + 2;
    const term = { season: "FALL", startYear: year, startsOn: year + "-09-10", endsOn: year + 1 + "-01-15" };
    await save("terms", term, 403);
    const termId = await save("terms", term, 200, root);
    await call(cs, "get", url + "?facultyId=" + eng.user.facultyId).expect(403);
    await call(student, "get", url + "?facultyId=" + eng.user.facultyId).expect(403);
    await save("levels", {}, 403, prof);
    const policy = {
      termId,
      registerFrom: "2025-01-02T10:00",
      registerUntil: year + "-09-09T11:00",
      addDropFrom: year + "-09-10T09:00",
      addDropUntil: year + "-09-21T18:00",
      lateUntil: null,
      withdrawUntil: year + "-11-01T18:00",
      lowCutoff: 2,
      highCutoff: 3,
      lowLimit: 12,
      standardLimit: 18,
      highLimit: 21,
      entrantLimit: 18,
      scaleVersion: 1,
      allowImprovement: true,
    };
    await save("policies", { ...policy, lowCutoff: 3.5 }, 409);
    const facultyTermId = await save("policies", policy);
    const fresh = (
      await call(root, "post", "/api/v1/admin/faculties")
        .send({ code: "87", name: "Academic QA" })
        .expect(201)
    ).body.data;
    await save("policies", { ...policy, scaleVersion: 3 }, 409, root, fresh.id);
    await save("policies", policy, 200, root, fresh.id);
    const firstBands = await db.gradeBand.findMany({ where: { facultyId: fresh.id, version: 1 } });
    assert.equal(firstBands.length, 17);
    assert.equal(Number(firstBands.find((b) => b.code === "A+").minPct), 97);
    await save("terms", { ...term, id: termId, startsOn: year + "-09-11" }, 409, root);
    assert.equal(
      (await read(eng, termId)).policies.find((p) => p.id === facultyTermId).registerFrom,
      policy.registerFrom,
    );
    const level = { programId, label: "Senior project", minCredits: 145, number: 9 };
    await save("levels", level, 404, cs, cs.user.facultyId);
    const levelId = await save("levels", level);
    await save("levels", { ...level, number: 8 }, 409);
    const course = {
      programId,
      code: "HNU873",
      titleEn: "Signals",
      titleAr: "إشارات",
      credits: 3,
      lectureHours: 2,
      tutorialHours: 0,
      labHours: 2,
      workshopHours: 0,
    };
    const courseId = await save("courses", course);
    const nextId = await save("courses", { ...course, code: "HNU874", requiredIds: [courseId] });
    await save("courses", { ...course, id: courseId, requiredIds: [nextId] }, 409);
    await save("courses", { ...course, id: courseId }, 404, cs, cs.user.facultyId);
    const shared = info.courses.find((c) => c.code === "CSE101");
    assert.equal(shared.canEdit, false);
    await save("courses", { ...course, id: shared.id }, 403);
    await save("plans", {
      programId,
      courseId,
      category: "FACULTY",
      mandatory: true,
      active: true,
      levelId,
      season: "FALL",
    });
    const group = { courseId, facultyTermId, doctorId, capacity: 4, code: "A", state: "DRAFT" };
    await save("groups", { ...group, doctorId: taId }, 409);
    await save("groups", group, 404, cs, cs.user.facultyId);
    await save("groups", { ...group, state: "OPEN" }, 409);
    const offeringId = await save("groups", group);
    await save("groups", { ...group, id: offeringId, state: "OPEN" }, 409);
    const section = { offeringId, sectionCode: "1", programId, capacity: 2, taIds: [taId] };
    await save("sections", { ...section, capacity: 6 }, 409);
    const sectionId = await save("sections", section);
    const lecture = {
      offeringId,
      sectionId: null,
      room: "E1",
      weekday: 2,
      kind: "LECTURE",
      startsAt: "10:00",
      endsAt: "11:00",
    };
    await save("meetings", lecture);
    const lab = { ...lecture, sectionId, kind: "LAB", room: "E2", startsAt: "11:00", endsAt: "12:00" };
    await save("groups", { ...group, id: offeringId, state: "OPEN" }, 409);
    const labId = await save("meetings", lab);
    await save("groups", { ...group, id: offeringId, state: "OPEN" });
    await save("remove-meeting", { id: labId, offeringId }, 409);
    const groupB = await save("groups", { ...group, code: "B" });
    await save("meetings", { ...lecture, offeringId: groupB }, 409);
    await save("meetings", { ...lecture, room: "E3", offeringId: groupB }, 409);
    const secB = await save("sections", { ...section, offeringId: groupB });
    await save("meetings", { ...lab, room: "E3", offeringId: groupB, sectionId: secB }, 409);
    const place = {
      studentIds: [studentId],
      facultyTermId,
      levelId,
      advisorId: doctorId,
      standing: "GOOD",
      groupCode: "A",
      sectionCode: "1",
      overrideReason: null,
    };
    const studentTermId = await save("placements", place);
    const bulk = (
      await db.student.findMany({
        where: {
          currentProgramId: programId,
          status: "ACTIVE",
          id: { not: studentId },
          user: { state: "ACTIVE" },
        },
        take: 2,
      })
    ).map((row) => row.id);
    assert.equal(bulk.length, 2);
    await save("placements", { ...place, studentIds: bulk });
    await save("placements", { ...place, studentIds: bulk }, 409);
    assert.equal(await db.studentTerm.count({ where: { studentId: { in: bulk }, termId } }), 2);
    await save("placements", { ...place, groupCode: "B" }, 409);
    const placement = await call(
      eng,
      "get",
      url +
        "/students?facultyId=" +
        eng.user.facultyId +
        "&termId=" +
        termId +
        "&q=" +
        student.user.student.studentNo,
    ).expect(200);
    assert.equal(placement.body.data.rows[0].terms[0].id, studentTermId);
    await save("enroll", { studentTermId, offeringId });
    await save("enroll", { studentTermId, offeringId }, 409);
    const schedule = (await call(student, "get", "/api/v1/me/schedule?termId=" + termId).expect(200)).body
      .data;
    assert.equal(schedule.length, 2);
    const courseGroups = (await read(root, termId)).groups;
    assert.equal(courseGroups.find((g) => g.id === offeringId)._count.enrollments, 1);
    const another = await db.studentTerm.findFirstOrThrow({ where: { termId, studentId: bulk[0] } });
    const last = await db.studentTerm.findFirstOrThrow({ where: { termId, studentId: bulk[1] } });
    const reserve = (row) =>
      call(eng, "post", url + "/enroll?facultyId=" + eng.user.facultyId).send({
        studentTermId: row.id,
        offeringId,
      });
    const responses = await Promise.all([reserve(another), reserve(last)]);
    assert.deepEqual(responses.map((res) => res.status).sort(), [200, 409]);
    assert.equal(await db.enrollment.count({ where: { sectionId } }), 2);
    await save("sections", { ...section, id: sectionId, capacity: 1 }, 409);
    await save("archive", { id: courseId, entity: "course", archived: true }, 409);
    await save("archive", { id: facultyTermId, entity: "facultyTerm", archived: true });
    await save("meetings", lecture, 404);
    assert.equal((await db.offering.findUniqueOrThrow({ where: { id: offeringId } })).state, "CLOSED");
    assert.equal(await db.enrollment.count({ where: { offeringId } }), 2);
    await save("archive", { id: facultyTermId, entity: "facultyTerm", archived: false });
    assert.equal((await db.offering.findUniqueOrThrow({ where: { id: offeringId } })).state, "CLOSED");
    await save("archive", { id: nextId, entity: "course", archived: true });
    await save("archive", { id: courseId, entity: "course", archived: true });
    await save("archive", { id: nextId, entity: "course", archived: false }, 409);
    await save("archive", { id: courseId, entity: "course", archived: false });
    await save("archive", { id: nextId, entity: "course", archived: false });
    await save("archive", { id: termId, entity: "term", archived: true }, 403);
    await save("archive", { id: termId, entity: "term", archived: true }, 200, root);
    const preserved = (await call(student, "get", "/api/v1/me/schedule?termId=" + termId).expect(200)).body
      .data;
    assert.equal(preserved.length, 2);
  });
}
