import { readSheet } from "read-excel-file/node";
import { Unzip, UnzipInflate } from "fflate";
import { z } from "zod";
import { audit, type Database, type Transaction } from "../../db.ts";
import { ApiError, notFound, universityEmail, uuid } from "../../http.ts";
import { facultyScope, type Principal } from "../auth/access.ts";

export const names = { email: universityEmail, nameEn: z.string().trim().min(1).max(140),
  nameAr: z.string().trim().min(1).max(140) };
export const admission = z.strictObject({
  ...names, programId: uuid, admissionYear: z.number().int().min(1900).max(new Date().getFullYear() + 1),
});
type Admission = z.infer<typeof admission>;
export const batch = z.array(admission).min(1).max(200);

// The HTTP limit covers compressed bytes. Bound the expanded workbook as well,
// before the spreadsheet reader builds XML trees in memory.
function checkWorkbookSize(buffer: Buffer) {
  let entries = 0, bytes = 0;
  const archive = new Unzip(entry => {
    if (++entries > 100) throw new ApiError(413, "Too many entries in workbook.");
    entry.ondata = (error, chunk) => {
      if (error) throw error;
      bytes += chunk.byteLength;
      if (bytes > 4 * 1024 * 1024) throw new ApiError(413, "Expanded workbook too large.");
    };
    entry.start();
  });
  archive.register(UnzipInflate);
  try {
    for (let i = 0; i < buffer.length; i += 2048) {
      archive.push(buffer.subarray(i, i + 2048), i + 2048 >= buffer.length);
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(400, "Invalid XLSX workbook.");
  }
}

export async function spreadsheet(buffer: Buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new ApiError(400, "Missing Excel workbook.");
  checkWorkbookSize(buffer);
  const [header, ...records] = await readSheet(buffer, 1).catch(() => {
    throw new ApiError(400, "Invalid XLSX workbook.");
  });
  const keys = ["email", "nameEn", "nameAr", "programId", "admissionYear"];
  if (!header || header.length !== keys.length || header.some((cell, i) => cell !== keys[i])) {
    throw new ApiError(400, "Expected headers: " + keys.join(", "));
  }
  return batch.parse(records.map(row => Object.fromEntries(keys.map((key, i) => [key, row[i]]))));
}

async function createStudent(tx: Transaction, actor: Principal, input: Admission) {
  const program = await tx.program.findFirst({
    where: { id: input.programId, facultyId: facultyScope(actor), active: true, faculty: { active: true } },
    select: { id: true, code: true, faculty: { select: { code: true } } },
  });
  if (!program) throw notFound();
  const { email, nameEn, nameAr, admissionYear } = input;
  const existing = await tx.user.findUnique({
    where: { email }, select: { nameEn: true, nameAr: true, student: true },
  });
  if (existing) {
    const s = existing.student;
    if (s && s.currentProgramId === program.id && s.admissionProgramId === program.id &&
        s.admissionYear === admissionYear && existing.nameEn === nameEn && existing.nameAr === nameAr) {
      return { email, studentNo: s.studentNo, id: s.id, created: false };
    }
    throw new ApiError(409, "An admission conflicts with an existing record.");
  }
  const latest = await tx.student.aggregate({
    where: { admissionProgramId: program.id, admissionYear }, _max: { serial: true },
  });
  const serial = (latest._max.serial ?? 0) + 1;
  if (serial > 99999) throw new ApiError(409, "Student number range exhausted.");
  const studentNo = [admissionYear, program.faculty.code, program.code, String(serial).padStart(5, "0")].join("-");
  const created = await tx.student.create({
    data: { studentNo, admissionYear, serial,
      admissionProgram: { connect: { id: program.id } }, currentProgram: { connect: { id: program.id } },
      user: { create: { email, nameEn, nameAr, role: "STUDENT" } } },
    select: { id: true },
  });
  await audit(tx, actor.id, "admit_student", created.id, "student");
  return { email, studentNo, id: created.id, created: true };
}

export function admit(db: Database, actor: Principal, inputs: Admission[]) {
  return db.$transaction(async tx => {
    // Serialize admissions per program, in stable order to avoid interleaved batch deadlocks.
    for (const id of [...new Set(inputs.map(i => i.programId))].sort()) {
      const scope = facultyScope(actor) ?? null;
      const found = await tx.$queryRaw<{id: string}[]>`
        SELECT id FROM programs WHERE id=${id}::uuid
        AND (${scope}::uuid IS NULL OR faculty_id=${scope}::uuid) FOR UPDATE`;
      if (found.length !== 1) throw notFound();
    }
    const results = [];
    for (const input of inputs) results.push(await createStudent(tx, actor, input));
    return results;
  }, { timeout: 30000 });
}
