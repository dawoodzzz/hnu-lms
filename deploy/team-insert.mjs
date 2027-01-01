// Executed inside the local pilot API by team-demo.mjs with an in-memory list of salted hashes.
import { readFileSync } from "node:fs";
if (
  process.env.NODE_ENV !== "staging" ||
  process.env.POSTGRES_DB !== "hnu_pilot" ||
  process.env.UNIVERSITY_DOMAINS !== "hnu.test" ||
  people.some((p) => !p.email.endsWith("@hnu.test"))
)
  throw Error("Pilot only");
const secret = (key) => readFileSync("/run/secrets/" + key, "utf8").trim();
process.env.DATABASE_URL =
  "postgresql://hnu_app:" +
  encodeURIComponent(secret("runtime")) +
  "@db:5432/hnu_pilot?sslmode=verify-full&sslrootcert=/run/secrets/db-ca";
process.env.MFA_KEY = secret("mfa");
process.env.AUTH_SECRET = secret("auth");
if (process.env.SMTP_USER) process.env.SMTP_PASSWORD = secret("smtp");
const { connect } = await import("./dist/db.js");
const db = connect();
const time = (hour) => new Date(Date.UTC(1970, 0, 1, hour));
try {
  await db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(71245024)");
      const [who] = await tx.$queryRawUnsafe(
        "SELECT current_database() db, current_user usr",
      );
      if (
        who.db !== "hnu_pilot" ||
        who.usr !== "hnu_app" ||
        !(await tx.auditEvent.count({ where: { action: "ise_pilot_v1" } }))
      )
        throw Error();
      const action = "team_registration_demo_v1";
      const active = await tx.user.count({
        where: { email: { in: people.map((p) => p.email) } },
      });
      if (await tx.auditEvent.count({ where: { action } })) {
        if (!hasFile || active !== people.length) throw Error();
        return;
      }
      // A local login override may verify an existing roster only.
      if (active || people.some((p) => !p.passwordHash)) throw Error();
      const ft = await tx.facultyTerm.findFirstOrThrow({
        where: {
          faculty: { code: "01" },
          term: { startYear: 2026, season: "FALL" },
        },
      });
      const { facultyId, id: facultyTermId, termId } = ft;
      const { id: programId } = await tx.program.create({
        data: {
          facultyId,
          code: "04",
          name: "Intelligent Systems Engineering · Team Lab",
          graduationCredits: 160,
          electiveCredits: 12,
        },
      });
      const { id: levelId } = await tx.level.create({
        data: {
          programId,
          number: 4,
          label: "Team Lab · Level 4",
          minCredits: 0,
        },
      });
      const ids = {},
        placements = [];
      for (const { ref, ...data } of people) {
        const staff = ["DOCTOR", "TA", "FACULTY_ADMIN"].includes(data.role);
        const account = await tx.user.create({
          data: {
            ...data,
            verifiedAt: new Date(),
            state: "ACTIVE",
            facultyId: staff ? facultyId : null,
            employeeNo: staff ? "DEMO-" + ref.toUpperCase() : null,
          },
        });
        ids[ref] = account.id;
      }
      for (let serial = 1; serial <= 5; serial++) {
        const { id: studentId } = await tx.student.create({
          data: {
            userId: ids["student" + serial],
            studentNo: "2026-01-04-0000" + serial,
            admissionYear: 2026,
            serial,
            admissionProgramId: programId,
            currentProgramId: programId,
          },
        });
        const { id } = await tx.studentTerm.create({
          data: {
            studentId,
            levelId,
            termId,
            facultyTermId,
            groupCode: "A",
            sectionCode: "1",
            advisorId: ids[serial % 2 ? "doctor1" : "doctor2"],
          },
        });
        placements.push(id);
      }
      // Illustrative codes and credits. Meeting times and teaching pairs come from the provided schedules.
      const courses = [
        [
          "LAB401",
          "Robotic System Programming",
          [7, 8, "Hall 3"],
          [7, 14, "Robotics Lab"],
          8,
          [1, 2, 3, 4, 5],
        ],
        [
          "LAB402",
          "Systems and Networks Security",
          [7, 10, "Hall 3"],
          [6, 8, "Class Room 7"],
          8,
          [1, 3],
        ],
        [
          "LAB303",
          "Machine Learning",
          [2, 14, "Drawing Hall 2"],
          [2, 12, "Innovation Lab"],
          2,
          [1, 2],
        ],
        [
          "LAB304",
          "Internet of Things",
          [3, 8, "Computer Lab 6"],
          [7, 16, "Hall Room 1"],
          8,
          [3, 4, 5],
        ],
      ];
      for (const [
        index,
        [code, titleEn, lecture, section, capacity, members],
      ] of courses.entries()) {
        const doctorId = ids["doctor" + (index + 1)];
        const { id: courseId } = await tx.course.create({
          data: {
            code,
            titleEn,
            credits: 3,
            lectureHours: 2,
            tutorialHours: 0,
            labHours: 2,
            workshopHours: 0,
          },
        });
        await tx.programCourse.create({
          data: {
            courseId,
            programId,
            levelId,
            category: "SPECIALIZATION",
            season: "FALL",
            mandatory: index !== 2,
          },
        });
        const { id: offeringId } = await tx.offering.create({
          data: {
            facultyTermId,
            courseId,
            doctorId,
            code: "A",
            capacity,
            state: "OPEN",
            waitlistEnabled: index === 2,
          },
        });
        const { id: sectionId } = await tx.section.create({
          data: {
            offeringId,
            programId,
            groupCode: "A",
            sectionCode: "1",
            capacity,
          },
        });
        await tx.sectionTa.create({
          data: { sectionId, taId: ids["ta" + (index + 1)] },
        });
        for (const [kind, [weekday, start, room]] of [
          ["LECTURE", lecture],
          ["LAB", section],
        ]) {
          await tx.meeting.create({
            data: {
              kind,
              room,
              weekday,
              startsAt: time(start),
              endsAt: time(start + 2),
              offeringId,
              sectionId: kind === "LAB" ? sectionId : null,
            },
          });
        }
        for (const [i, studentTermId] of placements.entries()) {
          const pending = index === 1 && i === 1;
          if (!members.includes(i + 1) && !pending) continue;
          await tx.enrollment.create({
            data: {
              studentTermId,
              courseId,
              offeringId,
              credits: 3,
              status: pending ? "PENDING_REVIEW" : "ENROLLED",
              registeredAt: pending ? null : new Date(),
              sectionId: pending ? null : sectionId,
            },
          });
        }
        await tx.coursePost.create({
          data: {
            offeringId,
            authorId: doctorId,
            kind: "ANNOUNCEMENT",
            title: titleEn + " · Section 1",
            body:
              "Team Lab · Meet in " +
              section[2] +
              " for the practical session. Check Schedule for your group times.",
            publishedAt: new Date(),
          },
        });
      }
      await tx.auditEvent.create({
        data: {
          action,
          entityId: programId,
          entityType: "program",
          newValue: "staging",
        },
      });
    },
    { timeout: 45000 },
  );
} catch (error) {
  console.log("SAFE_ERROR: " + (error.code ?? "GUARD"));
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
