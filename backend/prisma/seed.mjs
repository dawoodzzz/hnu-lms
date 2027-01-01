// Fictional HNU demonstration data. Stable IDs let a second run preserve local edits.
import { createHash, randomBytes, scryptSync } from "node:crypto";
import { localDatabase } from "./local-db.mjs";
import { defaultBands, scale } from "../src/modules/admin/academic/scale.ts";

const date = value => new Date(value);
const time = hour => date(`1970-01-01T${String(hour).padStart(2, "0")}:00:00Z`);
const rows = new Map();

function add(model, key, data) {
  const hex = createHash("sha256").update(`hnu-demo/v1/${model}/${key}`).digest("hex");
  const id = [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16),
    "a" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
  if (!rows.has(model)) rows.set(model, []);
  rows.get(model).push({ id, ...data });
  return id;
}

const engineering = add("faculty", "01", { code: "01", name: "Engineering" });
const computing = add("faculty", "02", { code: "02", name: "Computing", unitLabel: "DEPARTMENT" });

function program(facultyId, code, name, credits) {
  const id = add("program", name, { facultyId, code, name, graduationCredits: credits, electiveCredits: 12 });
  const levels = (facultyId === engineering ? [0, 30, 60, 90, 120] : [0, 30, 60, 90])
    .map((minCredits, i) => {
      const number = facultyId === engineering ? i : i + 1;
      return add("level", id + number, {
        programId: id, number, label: number === 0 ? "Preparatory" : "Level " + number, minCredits,
      });
    });
  return { id, facultyId, code, levelId: levels[0] };
}
const ise = program(engineering, "03", "Intelligent Systems Engineering", 148);
const mech = program(engineering, "02", "Mechanical Engineering", 148);
const cs = program(computing, "01", "Computer Science", 132);

function account(handle, nameEn, nameAr, role, facultyId, employeeNo) {
  return add("user", handle, {
    email: handle + "@hnu.test", nameEn, nameAr, role, facultyId, employeeNo,
    state: "ACTIVE", verifiedAt: date(handle.startsWith("2026-") ? "2026-08-01" : "2025-08-01"),
  });
}
account("superadmin", "Demo Super Admin", "مسؤول الجامعة التجريبي", "SUPER_ADMIN");
const admin = account("admin.eng", "Salma Hany", "سلمى هاني", "FACULTY_ADMIN", engineering, "ENG-001");
account("admin.cs", "Adel Mansour", "عادل منصور", "FACULTY_ADMIN", computing, "CS-001");
const nour = account("nour", "Nour Samir", "نور سمير", "DOCTOR", engineering, "ENG-002");
const aly = account("aly", "Aly Tarek", "علي طارق", "DOCTOR", engineering, "ENG-003");
const rana = account("rana", "Rana Nabil", "رنا نبيل", "DOCTOR", computing, "CS-002");
const hana = account("hana.ta", "Hana Kamal", "هنا كمال", "TA", engineering, "ENG-004");
const amr = account("amr.ta", "Amr Hassan", "عمرو حسن", "TA", engineering, "ENG-005");

const bands = new Map();
for (const facultyId of [engineering, computing]) {
  for (const band of defaultBands(facultyId)) {
    bands.set(facultyId + band.code, add("gradeBand", facultyId + band.code, band));
  }
}

function semester(startYear, season, start, end) {
  const termId = add("term", start, { startYear, season, startsOn: date(start), endsOn: date(end) });
  const offset = days => date(date(start).getTime() + days * 86400000);
  const summer = season === "SUMMER";
  const facultyTerms = new Map([engineering, computing].map(facultyId => [
    facultyId, add("facultyTerm", facultyId + start, {
      facultyId, termId, registerFrom: offset(-21), registerUntil: offset(-1),
      addDropFrom: offset(0), addDropUntil: offset(10), lateUntil: offset(5),
      withdrawUntil: offset(summer ? 30 : 65), lowCutoff: 2, highCutoff: 3,
      lowLimit: summer ? 3 : 12, standardLimit: summer ? 6 : 18, highLimit: summer ? 9 : 21,
      entrantLimit: summer ? 6 : 18, allowImprovement: true, scaleVersion: 1,
    }),
  ]));
  return { termId, facultyTerms, offset };
}
const fall = semester(2025, "FALL", "2025-09-21", "2026-01-22");
const spring = semester(2025, "SPRING", "2026-02-15", "2026-06-18");
semester(2025, "SUMMER", "2026-07-05", "2026-08-27");
const current = semester(2026, "FALL", "2026-09-20", "2027-01-21");

const roster = [
  ["Malak Fady","ملك فادي",ise], ["Youssef Adel","يوسف عادل",ise],
  ["Laila Omar","ليلى عمر",ise], ["Ziad Hassan","زياد حسن",ise],
  ["Farah Ashraf","فرح أشرف",ise], ["Karim Emad","كريم عماد",ise],
  ["Mariam Ali","مريم علي",ise], ["Omar Sami","عمر سامي",ise],
  ["Nada Mostafa","ندى مصطفى",mech], ["Ali Ehab","علي إيهاب",mech],
  ["Mona Khaled","منى خالد",cs], ["Adam Wael","آدم وائل",cs],
].map(([en, ar, p], i) => {
  const admissionYear = i < 4 ? 2025 : 2026;
  const serial = (i < 8 ? i % 4 : i % 2) + 1;
  const studentNo = [admissionYear, p.facultyId === engineering ? "01" : "02", p.code,
    String(serial).padStart(5, "0")].join("-");
  const userId = account(studentNo, en, ar, "STUDENT");
  const studentId = add("student", studentNo, {
    userId, studentNo, admissionYear, admissionProgramId: p.id, currentProgramId: p.id, serial,
  });
  const records = new Map();
  for (const term of i < 4 ? [fall, spring, current] : [current]) {
    records.set(term, add("studentTerm", studentNo + term.termId, {
      studentId, termId: term.termId, facultyTermId: term.facultyTerms.get(p.facultyId),
      levelId: p.levelId, groupCode: "A", sectionCode: String(1 + i % 2),
      advisorId: p === cs ? rana : nour, standing: i === 0 && term === spring ? "PROBATION" : "GOOD",
    }));
  }
  return { records, userId, facultyId: p.facultyId };
});

function course(code, titleEn, titleAr, programs, category, credits = 3) {
  const id = add("course", code, { code, titleEn, titleAr, credits, lectureHours: 2,
    tutorialHours: category === "GENERAL" ? 2 : 0, labHours: code.startsWith("CSE") ? 2 : 0, workshopHours: 0 });
  for (const p of programs) {
    add("programCourse", p.id + code, { programId: p.id, courseId: id, category,
      mandatory: true, levelId: p.levelId });
  }
  return { id, credits };
}
const intro = course("CSE101", "Programming I", "برمجة ١", [ise, cs], "SPECIALIZATION");
const advanced = course("CSE102", "Programming II", "برمجة ٢", [ise, cs], "SPECIALIZATION");
const calculus = course("MATH101", "Calculus I", "تفاضل وتكامل ١", [ise, mech, cs], "GENERAL");
const mechanics = course("MEC101", "Engineering Mechanics", "ميكانيكا هندسية", [ise, mech], "FACULTY");
const english = course("ENG101", "Technical English", "اللغة الإنجليزية التقنية", [ise, mech, cs], "UNIVERSITY", 2);
add("prerequisite", "programming", { courseId: advanced.id, requiredCourseId: intro.id });

function offer(term, subject, doctorId, code, capacity, weekday, hour, room) {
  const facultyId = doctorId === rana ? computing : engineering;
  const id = add("offering", subject.id + term.termId + code, {
    courseId: subject.id, facultyTermId: term.facultyTerms.get(facultyId), doctorId, code,
    capacity, state: term === current ? "OPEN" : "CLOSED",
  });
  const lecture = add("meeting", id, {
    offeringId: id, kind: "LECTURE", room, weekday, startsAt: time(hour), endsAt: time(hour + 2),
  });
  return { id, term, subject, doctorId, lecture };
}
const first = offer(fall, intro, nour, "A", 20, 1, 9, "ENG-101");
const repeat = offer(spring, intro, aly, "A", 20, 2, 9, "ENG-101");
const math = offer(current, calculus, aly, "A", 16, 2, 9, "ENG-201");
const introA = offer(current, intro, nour, "A", 4, 1, 9, "ENG-102");
const introB = offer(current, intro, rana, "B", 10, 1, 9, "CS-102");
const prog2 = offer(current, advanced, nour, "A", 16, 3, 11, "ENG-102");
const prog2B = offer(current, advanced, nour, "B", 16, 3, 13, "ENG-102");
const mechClass = offer(current, mechanics, aly, "A", 10, 4, 9, "ENG-104");
const writing = offer(current, english, rana, "A", 20, 4, 12, "CS-103");

function lab(sectionCode, taId, room) {
  const sectionId = add("section", "lab-" + sectionCode, {
    offeringId: introA.id, groupCode: "A", sectionCode, capacity: 2, programId: null,
  });
  add("sectionTa", sectionId, { sectionId, taId });
  add("meeting", sectionId, {
    offeringId: introA.id, sectionId, kind: "LAB", room,
    weekday: 3, startsAt: time(9), endsAt: time(11),
  });
  return sectionId;
}
const labs = [lab("1", hana, "LAB-01"), lab("2", amr, "LAB-02")];

function register(i, offering, status, extra = {}) {
  const { term, subject, doctorId } = offering;
  const studentTermId = roster[i].records.get(term);
  const requestedAt = term.offset(-15 + i / 24);
  const enrolled = ["COMPLETED", "ENROLLED", "WITHDRAWN", "DROPPED"].includes(status);
  const id = add("enrollment", studentTermId + offering.id, {
    studentTermId, offeringId: offering.id, courseId: subject.id, credits: subject.credits,
    status, requestedAt, registeredAt: enrolled ? requestedAt : null,
    queuedAt: status === "WAITLISTED" ? requestedAt : null,
    publishedBy: extra.bandId ? doctorId : null, ...extra,
  });
  add("auditEvent", id, {
    actorId: roster[i].userId, entityType: "enrollment", entityId: id,
    action: "registration", newValue: enrolled ? "enrolled" : status.toLowerCase(),
    createdAt: requestedAt,
  });
  if (extra.bandId || status === "DROPPED") {
    add("auditEvent", "result-" + id, {
      actorId: extra.bandId ? doctorId : admin, entityType: "enrollment", entityId: id,
      action: "status_change", oldValue: "enrolled", newValue: status.toLowerCase(),
      createdAt: extra.publishedAt ?? term.offset(4), reason: "Demo academic history",
    });
  }
  return id;
}

function task(offering, title, kind, weight, maxScore, start, end, options = {}) {
  return add("assessment", offering.id + title, {
    offeringId: offering.id, title, kind, weight, maxScore,
    opensAt: offering.term.offset(start), dueAt: offering.term.offset(end),
    closesAt: offering.term.offset(end), publishedAt: offering.term.offset(0), ...options,
  });
}
function complete(classroom, marks) {
  const exam = task(classroom, "Final assessment", "EXAM", 100, 100, 100, 101);
  marks.forEach((percentage, i) => {
    const [letter] = scale.find(([, minimum]) => percentage >= minimum);
    const publishedAt = classroom.term.offset(110);
    const enrollmentId = register(i, classroom, "COMPLETED", {
      percentage, bandId: bands.get(roster[i].facultyId + letter), publishedAt,
    });
    add("assessmentResult", enrollmentId, {
      enrollmentId, assessmentId: exam, score: percentage, gradedBy: classroom.doctorId,
      releasedAt: publishedAt,
    });
  });
}
complete(first, [52, 93, 84, 89]);
complete(repeat, [86]); // The first student passes the second attempt.
for (const i of [0, 1, 2, 3]) register(i, prog2, "ENROLLED");

const classList = [4, 5, 6, 7].map(i =>
  register(i, introA, "ENROLLED", { sectionId: labs[i % 2] }));
register(10, introB, "ENROLLED");
register(11, introA, "WAITLISTED");
register(8, mechClass, "ENROLLED");
register(9, mechClass, "ENROLLED");
register(8, writing, "WITHDRAWN", {
  bandId: bands.get(engineering + "W"), publishedAt: current.offset(40),
});
register(9, writing, "DROPPED");
register(7, writing, "PENDING_REVIEW", {
  requestedAt: current.offset(2), exceptionReason: "Late addition after a timetable change",
});
register(3, writing, "REJECTED", {
  requestedAt: current.offset(2), exceptionReason: "Late addition",
  reviewedBy: nour, reviewedAt: current.offset(3), decisionNote: "No exception granted.",
});
for (let i = 0; i < roster.length; i++) register(i, math, "ENROLLED");

const quiz = task(introA, "Variables and loops", "QUIZ", 20, 10, 14, 16, { timeLimitMin: 15 });
const assignment = task(introA, "Sum a list", "ASSIGNMENT", 30, 30, 17, 24, {
  instructions: "Explain how to sum the numbers in a list and include an example.",
});
task(introA, "Practical exam", "EXAM", 50, 50, 105, 106);
for (const offering of [introB, prog2, prog2B, math, mechClass, writing]) {
  task(offering, "Coursework", "ASSIGNMENT", 40, 40, 28, 42);
  task(offering, "Final exam", "EXAM", 60, 60, 108, 109);
}
const q1 = add("quizQuestion", "loop", { assessmentId: quiz, position: 1, kind: "SHORT_ANSWER",
  prompt: "How many iterations run for i = 0 while i < 4, incrementing by 1?", answerKey: "4", points: 6 });
const q2 = add("quizQuestion", "boolean", { assessmentId: quiz, position: 2, kind: "TRUE_FALSE",
  prompt: "A Boolean value can be true or false.", answerKey: "true", points: 4 });

classList.forEach((enrollmentId, i) => {
  const correct = i !== 1;
  const resultId = add("assessmentResult", quiz + enrollmentId, {
    assessmentId: quiz, enrollmentId, startedAt: current.offset(15),
    submittedAt: current.offset(15 + 10 / 1440), score: correct ? 10 : 4,
    gradedBy: nour, releasedAt: current.offset(16),
  });
  add("quizAnswer", q1 + resultId, { resultId, questionId: q1, response: correct ? "4" : "5", awarded: correct ? 6 : 0 });
  add("quizAnswer", q2 + resultId, { resultId, questionId: q2, response: "true", awarded: 4 });
  add("assessmentResult", assignment + enrollmentId, {
    assessmentId: assignment, enrollmentId, response: "Start at zero and add each value. Example: 1 + 2 + 3 = 6.",
    score: 29 - i, gradedBy: nour, submittedAt: current.offset(22), releasedAt: current.offset(25),
  });
  for (let week = 0; week < 3; week++) {
    add("attendance", enrollmentId + week, {
      meetingId: introA.lecture, enrollmentId, heldOn: current.offset(1 + week * 7),
      mark: week === 1 ? ["PRESENT", "LATE", "EXCUSED", "ABSENT"][i] : "PRESENT", markedBy: nour,
    });
  }
});

function post(key, kind, authorId, body, day, title, parentId) {
  return add("coursePost", key, { offeringId: introA.id, kind, authorId, body, title, parentId,
    ...(kind === "MATERIAL" ? { weekNumber: 1 } : {}),
    publishedAt: current.offset(day) });
}
post("welcome", "ANNOUNCEMENT", nour, "Bring your laptop to the first lab.", 0, "Welcome to Programming I");
post("notes", "MATERIAL", nour, "A loop repeats its body while its condition is true.", 1, "Loop basics");
// Separate materials in the same course and week without changing existing enrollments.
for (const [group, title, body] of [
  [prog2, "Classes and objects", "Model a student as a class. Which fields belong to each instance?"],
  [prog2B, "Constructor practice", "Write a constructor that initializes the title and code of a course."],
]) {
  add("coursePost", "intro-" + group.id, { offeringId: group.id, kind: "MATERIAL",
    authorId: nour, title, body, weekNumber: 1, publishedAt: current.offset(2) });
}
const discussion = post("ask", "DISCUSSION", roster[4].userId, "Can the input list be empty?", 18, "Assignment question");
post("reply", "REPLY", hana, "Yes. Return zero for an empty list.", 19, null, discussion);

const demoPassword = process.env.HNU_DEMO_PASSWORD;
if (!demoPassword || demoPassword.length < 16 || demoPassword === "replace_demo_password") {
  throw new Error("Set a private HNU_DEMO_PASSWORD in backend/.env.");
}
function passwordHash() {
  const salt = randomBytes(16);
  const digest = scryptSync(demoPassword, salt, 64);
  return ["scrypt", salt.toString("hex"), digest.toString("hex")].join("$");
}

// Some rows (e.g. lab meetings) depend on models first encountered later
// when constructing the fixtures. Insert each complete batch in dependency order.
// New development fixtures start in the same state as data upgraded by migration.
for (const group of rows.get("offering")) {
  const published = rows.get("assessment").filter(a => a.offeringId === group.id && a.publishedAt);
  if (published.length) group.gradingState = published.some(a =>
    rows.get("assessmentResult").some(r => r.assessmentId === a.id)) ? "FROZEN" : "PUBLISHED";
}

const order = [
  "faculty", "program", "user", "student", "term", "facultyTerm", "level", "studentTerm",
  "course", "programCourse", "prerequisite", "offering", "section", "sectionTa", "meeting",
  "gradeBand", "enrollment", "assessment", "assessmentResult", "quizQuestion", "quizAnswer",
  "attendance", "coursePost", "auditEvent",
];
if (order.length !== rows.size || order.some(model => !rows.has(model))) {
  throw new Error("Seed model list and fixture batches differ.");
}
export async function seed(db) {
  const inserted = await db.$transaction(async tx => {
    let count = 0;
    for (const model of order) {
      const data = rows.get(model);
      // Only insert missing seed IDs. A conflicting natural key aborts the transaction.
      const existing = await tx[model].findMany({
        where: { id: { in: data.map(row => row.id) } }, select: { id: true },
      });
      const ids = new Set(existing.map(row => row.id));
      const missing = data.filter(row => !ids.has(row.id));
      if (!missing.length) continue;
      if (model === "user") for (const user of missing) user.passwordHash = passwordHash();
      const added = await tx[model].createMany({ data: missing });
      count += added.count;
    }
    // Match the migration's manual registers without replacing a later staff decision.
    const sessions = await tx.attendanceSession.createMany({
      data: rows.get("attendance").map(({meetingId,heldOn,markedBy}) => ({
        meetingId, heldOn, staffId: markedBy, mode: "MANUAL",
      })),
      skipDuplicates: true,
    });
    return count + sessions.count;
  }, { isolationLevel: "Serializable", timeout: 30000 });
  console.log(`Seeded ${rows.size+1} models. Inserted ${inserted} new records.`);
}

if (import.meta.main) {
  const db = localDatabase();
  try {
    await seed(db);
  } finally {
    await db.$disconnect();
  }
}

