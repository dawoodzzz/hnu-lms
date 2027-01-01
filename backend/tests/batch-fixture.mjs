import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

// Only called inside an isolated test schema. The offline grader receives a synthetic PDF.
export async function batchFixture(
  db,
  count = 30,
  document = Buffer.from("%PDF-1.7\n%%EOF"),
) {
  const first = await db.enrollment.findFirstOrThrow({
    where: {
      offering: { state: "OPEN", code: "A", course: { code: "CSE101" } },
      studentTerm: { student: { studentNo: "2026-01-03-00001" } },
    },
    include: {
      studentTerm: { include: { student: { include: { user: true } } } },
      offering: true,
    },
  });
  const st = first.studentTerm,
    source = st.student;
  const doctorId = first.offering.doctorId;
  const course = await db.course.create({
    data: {
      code: "BCH401",
      titleEn: "Engineering mechanics",
      credits: 2,
      lectureHours: 2,
      labHours: 0,
      tutorialHours: 0,
      workshopHours: 0,
    },
  });
  const group = await db.offering.create({
    data: {
      courseId: course.id,
      facultyTermId: st.facultyTermId,
      doctorId,
      code: "Z",
      capacity: 80,
      state: "OPEN",
    },
  });
  const sections = await Promise.all(
    ["1", "2"].map((sectionCode) =>
      db.section.create({
        data: {
          offeringId: group.id,
          groupCode: "Z",
          sectionCode,
          capacity: 40,
        },
      }),
    ),
  );
  const at = (n) => new Date(Date.now() + n * 60000);
  const task = await db.assessment.create({
    data: {
      offeringId: group.id,
      title: "Forces and motion",
      kind: "ASSIGNMENT",
      weight: 10,
      maxScore: 10,
      opensAt: at(-120),
      dueAt: at(120),
      closesAt: at(240),
      publishedAt: at(-60),
    },
  });
  const guide = await db.aiGradingGuide.create({
    data: {
      authorId: doctorId,
      assessmentId: task.id,
      version: 1,
      instructions: "Check units and method.",
      maximum: 10,
      questions: [
        {
          label: "Forces",
          points: 10,
          criteria: [
            { label: "Method", points: 6 },
            { label: "Units", points: 4 },
          ],
        },
      ],
    },
  });
  const fileKey = randomUUID();
  await writeFile(join(process.env.MATERIALS_DIR, fileKey), document);
  const receipts = [];
  for (let i = 0; i < count + 2; i++) {
    let studentTermId = st.id;
    if (i) {
      const serial = 600 + i,
        studentNo = "2026-01-03-" + String(serial).padStart(5, "0");
      const person = await db.user.create({
        data: {
          role: "STUDENT",
          state: "ACTIVE",
          nameEn: "Test student " + String(i).padStart(2, "0"),
          nameAr: "طالب تجريبي " + i,
          verifiedAt: new Date(),
          email: studentNo + "@hnu.test",
          passwordHash: source.user.passwordHash,
        },
      });
      const student = await db.student.create({
        data: {
          userId: person.id,
          admissionProgramId: source.admissionProgramId,
          currentProgramId: source.currentProgramId,
          admissionYear: 2026,
          studentNo,
          serial,
        },
      });
      studentTermId = (
        await db.studentTerm.create({
          data: {
            studentId: student.id,
            termId: st.termId,
            facultyTermId: st.facultyTermId,
            levelId: st.levelId,
            advisorId: st.advisorId,
          },
        })
      ).id;
    }
    const e = await db.enrollment.create({
      data: {
        offeringId: group.id,
        courseId: course.id,
        studentTermId,
        sectionId: sections[i % 2].id,
        status: "ENROLLED",
        credits: 2,
        registeredAt: new Date(),
      },
    });
    if (i === count + 1) continue;
    const result = await db.assessmentResult.create({
      data: {
        assessmentId: task.id,
        enrollmentId: e.id,
        revision: 1,
        submittedAt: new Date(),
      },
    });
    receipts.push(
      await db.submissionRevision.create({
        data: {
          resultId: result.id,
          version: 1,
          requestKey: randomUUID(),
          ...(i === count
            ? { response: "Typed answer" }
            : {
                fileKey,
                fileSize: document.length,
                fileName: "answer.pdf",
                fileType: "application/pdf",
              }),
        },
      }),
    );
  }
  return { group, task, guide, receipts };
}
