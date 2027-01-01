import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test, before, after } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const run = (sql, args = []) => db.query(sql, args);
const insert = async (sql, args) => (await run(sql + " RETURNING id", args)).rows[0].id;
const reject = (sql, args, code) => assert.rejects(run(sql, args), { code });

before(async () => {
  // Exercise the checked-in SQL, including PostgreSQL-only checks, on an empty database.
  const migrations = new URL("../prisma/migrations/", import.meta.url);
  for (const dir of (await readdir(migrations)).filter(name => /^\d+_/.test(name)).sort()) {
    await db.exec(await readFile(new URL(dir + "/migration.sql", migrations), "utf8"));
  }
});

after(() => db.close());

test("the database has exactly the documented tables, columns and foreign keys", async () => {
  const design = await readFile(new URL("../../docs/HNU-Database-Design.md", import.meta.url), "utf8");
  const rows = [...design.matchAll(/^\| \*\*(\w+)\*\* \| (.*?)<br>/gm)];
  assert.equal(rows.length, 39);
  const fields = rows.flatMap(([, table, spec]) =>
    ["id uuid", "created_at ts", ...spec.split(", ")].map(field => {
      const [name, type, target] = field.split(" ");
      return { field: table + "." + name, parent: type === "→" ? target : null };
    }));
  const columns = await run("SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public'");
  const actual = columns.rows.map(r => r.table_name + "." + r.column_name + (r.is_nullable === "YES" ? "?" : ""));
  assert.deepEqual(actual.sort(), fields.map(f => f.field).sort());
  // For a composite FK the leading column identifies the target.
  // The other columns check that both records have the same scope.
  const keys = await run(`
    SELECT c.conrelid::regclass::text AS child, a.attname, c.confrelid::regclass::text AS parent
    FROM pg_constraint c JOIN pg_attribute a
      ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`);
  const expected = fields.filter(f => f.parent).map(f => f.field.replace("?", "") + "→" + f.parent);
  assert.equal(keys.rows.length, 83);
  assert.deepEqual(keys.rows.map(k => k.child + "." + k.attname + "→" + k.parent).sort(), expected.sort());
});

test("reject invalid faculty codes, staff without a faculty and incomplete tokens", async () => {
  await reject("INSERT INTO faculties (code, name) VALUES ('00', 'Invalid')", [], "23514");
  const user = "INSERT INTO users (email,role,name_en,name_ar,token_digest) VALUES ('x@hnu.test',$1,'Test','اختبار',$2)";
  await reject(user, ["doctor", null], "23514");
  await reject(user, ["student", "partial"], "23514");
});

test("enforce shared-section, course, term, retake and submission constraints", async () => {
  const faculty = await insert("INSERT INTO faculties (code,name) VALUES ('01','Engineering')");
  const program = await insert("INSERT INTO programs (faculty_id,code,name,graduation_credits,elective_credits) VALUES ($1,'03','Intelligent Systems',148,22)", [faculty]);
  const level = await insert("INSERT INTO levels (program_id,number,label,min_credits) VALUES ($1,0,'Prep',0)", [program]);
  const doctor = await insert("INSERT INTO users (email,role,name_en,name_ar,faculty_id,employee_no) VALUES ('teacher@hnu.test','doctor','Teacher','مدرس',$1,'E1')", [faculty]);
  const user = await insert("INSERT INTO users (email,role,name_en,name_ar) VALUES ('student@hnu.test','student','Student','طالب')");
  const student = await insert("INSERT INTO students (user_id,student_no,admission_year,admission_program_id,current_program_id,serial) VALUES ($1,'2026-01-03-00042',2026,$2,$2,42)", [user, program]);
  const newCourse = code => insert("INSERT INTO courses (code,title_en,credits,lecture_hours,tutorial_hours,lab_hours,workshop_hours) VALUES ($1,$1,3,2,2,0,0)", [code]);
  const course = await newCourse("MATH101");
  const other = await newCourse("MATH102");
  await reject("INSERT INTO prerequisites (course_id,required_course_id) VALUES ($1,$1)", [course], "23514");

  async function openTerm(year) {
    const term = await insert("INSERT INTO terms (start_year,season,starts_on,ends_on) VALUES ($1::int,'fall',make_date($1::int,9,1),make_date($1::int,12,31))", [year]);
    const facultyTerm = await insert(`
      INSERT INTO faculty_terms (faculty_id,term_id,register_from,register_until,add_drop_from,add_drop_until,
        withdraw_until,low_cutoff,high_cutoff,low_limit,standard_limit,high_limit,allow_improvement,scale_version)
      SELECT $1,id,starts_on-14,starts_on-1,starts_on,starts_on+7,starts_on+30,2,3,12,18,21,true,1
      FROM terms WHERE id=$2`, [faculty, term]);
    const record = await insert("INSERT INTO student_terms (student_id,faculty_term_id,term_id,level_id) VALUES ($1,$2,$3,$4)", [student, facultyTerm, term, level]);
    const offer = code => insert("INSERT INTO offerings (course_id,faculty_term_id,doctor_id,code,capacity,state) VALUES ($1,$2,$3,$4,40,'open')", [course, facultyTerm, doctor, code]);
    return { facultyTerm, record, a: await offer("A"), b: await offer("B") };
  }

  const first = await openTerm(2026);
  const next = await openTerm(2027);
  await reject("UPDATE student_terms SET faculty_term_id=$1 WHERE id=$2", [first.facultyTerm, next.record], "23503");
  const addSection = "INSERT INTO sections (offering_id,group_code,section_code,capacity) VALUES ($1,'A','1',20)";
  const section = await insert(addSection, [first.a]);
  await reject(addSection, [first.a], "23505");
  await reject("INSERT INTO meetings (offering_id,section_id,kind,room,weekday,starts_at,ends_at) VALUES ($1,$2,'lab','L1',1,'08:00','10:00')", [first.b, section], "23503");

  const enroll = "INSERT INTO enrollments (student_term_id,offering_id,course_id,section_id,status,credits,registered_at) VALUES ($1,$2,$3,$4,'enrolled',3,now())";
  await reject(enroll, [first.record, first.b, course, section], "23503");
  await reject(enroll, [first.record, first.a, other, section], "23503");
  const initial = await insert(
    "INSERT INTO enrollments (student_term_id,offering_id,course_id,status,credits,queued_at) VALUES ($1,$2,$3,'waitlisted',3,now())",
    [first.record, first.a, course],
  );
  await reject(enroll, [first.record, first.b, course, null], "23505");
  await run("UPDATE enrollments SET status='enrolled', section_id=$2, registered_at=now() WHERE id=$1", [initial, section]);
  await reject(enroll, [first.record, first.b, course, null], "23505");
  await run("UPDATE enrollments SET status='dropped' WHERE id=$1", [initial]);
  const second = await insert(enroll, [first.record, first.b, course, null]);

  const band = await insert("INSERT INTO grade_bands (faculty_id,version,code,min_pct,points,gpa_mode,passes) VALUES ($1,1,'F',0,0,'count',false)", [faculty]);
  await run("UPDATE enrollments SET status='completed',percentage=55,band_id=$1,published_at=now(),published_by=$2 WHERE id=$3", [band, doctor, second]);
  await reject(enroll, [first.record, first.a, course, section], "23505");
  const retake = await insert(enroll, [next.record, next.a, course, null]);
  assert.notEqual(retake, second);
  const task = await insert("INSERT INTO assessments (offering_id,kind,title,weight,max_score) VALUES ($1,'quiz','Quiz 1',20,10)", [next.a]);
  await reject("UPDATE assessments SET weight=101 WHERE id=$1", [task], "23514");
  const submit = "INSERT INTO assessment_results (assessment_id,enrollment_id,score) VALUES ($1,$2,0)";
  await reject(submit.replace(",0)", ",11)"),[task,retake],"23514");
  await reject(submit,[task,second],"23514");
  await run(submit, [task, retake]);
  await reject(submit, [task, retake], "23505");
  await reject("DELETE FROM courses WHERE id=$1", [course], "23503");
});
