import {bootstrapPilot} from "../dist/modules/admin/academic/imports.js";
import {readFileSync} from "node:fs";
import {randomBytes,scryptSync} from "node:crypto";
import {connect} from "../dist/db.js";
import {defaultBands} from "../dist/modules/admin/academic/scale.js";
const pilot=JSON.parse(readFileSync(new URL("HNU-ISE-Pilot.demo.json",import.meta.url)));
const secret=readFileSync("/run/secrets/demo","utf8").trim();
const people=[...pilot.staff,...pilot.students];
const individual=process.env.PILOT_CREDENTIALS==="individual";
if(individual !== secret.startsWith("{")) throw Error("Pilot credential mode mismatch.");
const passwords=individual ? JSON.parse(secret) : null;
if(individual && (Object.keys(passwords).length!==people.length ||
  new Set(Object.values(passwords)).size!==people.length ||
  !people.every(({email})=>typeof passwords[email]==="string" && /^[A-Za-z0-9_-]{24}$/.test(passwords[email]))))
  throw Error("Missing or repeated pilot credentials.");
if(process.env.NODE_ENV!=="staging" || process.env.POSTGRES_DB!=="hnu_pilot" ||
  process.env.UNIVERSITY_DOMAINS!=="hnu.test" || pilot.productionReady!==false ||
  secret.length<20 || !people.every(x=>x.email.endsWith("@hnu.test"))) throw Error("Demo only");
const db=connect();
const shift=n=>new Date(Date.now()+n*86400000);
const time=s=>new Date("1970-01-01T"+s+":00Z");
const entry=(m,offeringId,sectionId=null)=>({...m,offeringId,sectionId,startsAt:time(m.startsAt),endsAt:time(m.endsAt)});
const lessons={
 MEC0001:["Workshop orientation","Review the workshop layout. Identify the emergency exits, eye protection and safe working areas before the first practical."],
 GEN0002:["Functions and domains","Sketch f(x) = x² and g(x) = √x. Compare their domains and find the points where the graphs intersect."],
 GEN0003:["Measurements and units","Record the length of the same object three times. Calculate the mean and express your measurements in SI units."],
 GEN0004:["Forces and vectors","Resolve a force of 50 N acting at 30 degrees into its horizontal and vertical components."],
 GEN0005:["Reading an engineering abstract","Identify the research question, method and main finding in a short engineering abstract."],
 GEN0006:["Working with spreadsheets","Create a worksheet of five measurements. Use formulas to calculate the mean, minimum and maximum."]
};
try {
 await db.$transaction(async tx=>{
  const [current]=await tx.$queryRawUnsafe("SELECT current_database() db,current_user usr");
  if(current.db!=="hnu_pilot" || current.usr!=="hnu_app")throw Error("Refusing a non-pilot target.");
  await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(80498126)");
  if(await tx.auditEvent.count({where:{action:"ise_pilot_v1"}})){
    console.log("Pilot already loaded. Existing work preserved.");return;
  }
  if(await tx.user.count() || await tx.faculty.count())throw Error("Pilot requires a fresh database.");
  const fac={},users={},course={},registration={};
  for (const data of pilot.faculties)fac[data.code]=(await tx.faculty.create({data})).id;
  const {facultyCode,...program}=pilot.program,facultyId=fac[facultyCode];
  const {id:programId}=await tx.program.create({data:{facultyId,...program}});
  const {id:levelId}=await tx.level.create({data:{programId,...pilot.level}});
  const startsOn=shift(-7),endsOn=shift(120);
  const {id:termId}=await tx.term.create({data:{startsOn,endsOn,season:pilot.term.season,startYear:pilot.term.startYear}});
  await tx.gradeBand.createMany({data:defaultBands(facultyId)});
  const {id:facultyTermId}=await tx.facultyTerm.create({data:{...pilot.policy,termId,facultyId,registerFrom:shift(-14),registerUntil:shift(45),lateUntil:shift(47),addDropFrom:shift(47),addDropUntil:shift(54),withdrawUntil:shift(90)}});
  let serial=0;
  for(const person of people){
   const {ref,email,nameEn,nameAr,employeeNo,role="STUDENT",admissionYear,placement}=person;
   const password=individual ? passwords[email] : secret;
   const salt=randomBytes(16);
   const passwordHash=["scrypt",salt.toString("hex"),scryptSync(password,salt,64).toString("hex")].join("$");
   const {id:userId}=await tx.user.create({data:{email,nameEn,nameAr,employeeNo,role,facultyId:fac[person.facultyCode]??null,state:"ACTIVE",verifiedAt:new Date(),passwordHash}});
   users[ref]=userId;
   if(role!=="STUDENT")continue;
   const studentNo=[admissionYear,facultyCode,program.code,String(++serial).padStart(5,"0")].join("-");
   const {id:studentId}=await tx.student.create({data:{admissionYear,serial,studentNo,userId,admissionProgramId:programId,currentProgramId:programId}});
   const {level,advisorRef,...codes}=placement;
   registration[ref]=(await tx.studentTerm.create({data:{...codes,studentId,termId,facultyTermId,levelId,advisorId:users[advisorRef]}})).id;
  }
  for(const {plan,prerequisites,...data} of pilot.courses){
   if(prerequisites?.length!==0)throw Error("Unexpected entry prerequisite");
   const {level,...link}=plan;
   const c=await tx.course.create({data});course[c.code]=c;
   await tx.programCourse.create({data:{...link,courseId:c.id,programId,levelId}});
  }
  for(const [index,g] of pilot.offerings.entries()){
   const {id:courseId,credits}=course[g.courseCode],doctorId=users[g.doctorRef];
   const {id:offeringId}=await tx.offering.create({data:{courseId,doctorId,facultyTermId,code:g.code,capacity:g.capacity,state:g.state}});
   const ids={};
   await tx.meeting.create({data:entry(g.lecture,offeringId)});
   for(const s of g.sections){
    const {id}=await tx.section.create({data:{offeringId,programId,groupCode:g.code,sectionCode:s.sectionCode,capacity:s.capacity}});
    ids[s.sectionCode]=id;
    for(const ref of s.taRefs)await tx.sectionTa.create({data:{sectionId:id,taId:users[ref]}});
    await tx.meeting.create({data:entry(s.meeting,offeringId,id)});
   }
   const [title,body]=lessons[g.courseCode];
   await tx.coursePost.create({data:{offeringId,authorId:doctorId,kind:"MATERIAL",title:title+" · Group "+g.code,body,weekNumber:1,publishedAt:shift(-2)}});
   if(index<6)await tx.coursePost.create({data:{offeringId,authorId:doctorId,kind:"ANNOUNCEMENT",title:"Welcome to "+course[g.courseCode].titleEn,body:"Group "+g.code+" · Read the week 1 notes and check your section timetable before class.",publishedAt:new Date(Date.now()-3600000*(index+1))}});
   for(const {ref,placement} of pilot.students){
    if(placement.groupCode!==g.code)continue;
    const partial=["ST01","ST02","ST03","ST21"].includes(ref);
    const pending=(ref==="ST02"&&g.courseCode==="GEN0002")||(ref==="ST03"&&g.courseCode==="GEN0004");
    if(partial&&!pending&&!["GEN0003","GEN0005","GEN0006"].includes(g.courseCode)&&!(["ST01","ST21"].includes(ref)&&g.courseCode==="GEN0002"))continue;
    await tx.enrollment.create({data:{studentTermId:registration[ref],courseId,offeringId,credits,
      status:pending?"PENDING_REVIEW":"ENROLLED",requestedAt:shift(-3),registeredAt:pending?null:shift(-2),
      sectionId:pending?null:ids[placement.sectionCode]??null}});
   }
  }
  await tx.auditEvent.create({data:{actorId:users.SA,action:"ise_pilot_v1",entityId:programId,entityType:"program",newValue:"staging"}});
  console.log("Pilot ready. 40 students, 6 courses, 12 groups, 16 sections, 28 meetings.");
 },{timeout:60000});
 const reviewed=JSON.parse(readFileSync(new URL("HNU-ISE-Prep-2026.pilot.json",import.meta.url)));
 try{await bootstrapPilot(db,reviewed);}
 catch(error){if(error?.status!==409)throw error;console.log("Existing academic setup differs. Review the pilot package manually.");}
} finally {await db.$disconnect()}
