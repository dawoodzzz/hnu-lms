import type { AdminFaculty, TermRef, UserProfile } from '../../../shared/contracts'
export type Term = TermRef & { locked: boolean; archived: boolean; startsOn: string; endsOn: string }
export type Policy = {
  id: string
  termId: string
  archived: boolean
  registerFrom: string
  registerUntil: string
  addDropFrom: string
  addDropUntil: string
  withdrawUntil: string
  lateUntil: string | null
  lowLimit: string
  standardLimit: string
  highLimit: string
  entrantLimit: string | null
  lowCutoff: string
  highCutoff: string
  allowImprovement: boolean
  scaleVersion: number
}
export type Level = { id: string; programId: string; label: string; number: number; minCredits: string }
export type Plan = {
  id: string
  programId: string
  levelId: string | null
  category: string
  season: string | null
  mandatory: boolean
  active: boolean
}
export type Course = {
  id: string
  code: string
  titleEn: string
  titleAr: string | null
  credits: string
  lectureHours: string
  tutorialHours: string
  labHours: string
  workshopHours: string
  archived: boolean
  canEdit: boolean
  locked: boolean
  plans: Plan[]
  requirements: { id: string; code: string }[]
}
export type Section = {
  id: string
  sectionCode: string
  programId: string | null
  capacity: number
  assistants: { taId: string }[]
  _count: { enrollments: number }
}
export type Meeting = {
  id: string
  weekday: number
  startsAt: string
  endsAt: string
  sectionId: string | null
  kind: string
  room: string
  _count: { attendance: number; sessions: number }
}
export type Group = {
  id: string
  courseId: string
  doctorId: string
  state: string
  code: string
  capacity: number
  sections: Section[]
  meetings: Meeting[]
  _count: { enrollments: number }
}
export type Setup = {
  terms: Term[]
  policies: Policy[]
  levels: Level[]
  staff: Pick<UserProfile, 'id' | 'nameEn' | 'employeeNo' | 'role' | 'state'>[]
  courses: Course[]
  groups: Group[]
}
export type Placement = {
  id: string
  levelId: string
  groupCode: string | null
  sectionCode: string | null
  advisorId: string | null
  standing: string
  overrideReason: string | null
  enrollments: {
    offeringId: string
    courseId: string
    status: 'ENROLLED' | 'PENDING_REVIEW' | 'WAITLISTED'
    course: { code: string }
    offering: { code: string }
  }[]
}
export type Learner = {
  id: string
  studentNo: string
  currentProgramId: string
  user: { nameEn: string; state: string }
  status: string
  admissionYear: number
  terms: Placement[]
}
export type Editor =
  | { kind: 'terms'; row?: Term }
  | { kind: 'policies' }
  | { kind: 'levels'; row?: Level }
  | { kind: 'courses'; row?: Course }
  | { kind: 'plans'; course: Course; row?: Plan }
  | { kind: 'groups'; row?: Group }
  | { kind: 'sections'; group: Group; row?: Section }
  | { kind: 'meetings'; group?: Group; row?: Meeting }
  | { kind: 'remove-meeting'; group: Group; row: Meeting }
  | {
      kind: 'archive'
      entity: 'term' | 'course' | 'facultyTerm'
      row: { id: string; archived: boolean }
      name: string
    }
  | { kind: 'placements'; students: Learner[] }
  | { kind: 'enroll'; student: Learner }
export type Context = {
  faculty: AdminFaculty
  data: Setup
  term?: Term
  policy?: Policy
  available: boolean
  edit: (p: Editor) => void
}
export const days = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const nameOf = (g: Group, d: Setup) =>
  d.courses.find((c) => c.id === g.courseId)?.code + ' · Group ' + g.code
export const sectionsOf = (g: Group, faculty: AdminFaculty) =>
  g.sections.map((s) => ({
    value: s.id,
    label:
      'Section ' +
      s.sectionCode +
      (s.programId ? ' · ' + faculty.programs.find((p) => p.id === s.programId)?.name : ''),
  }))
export const staffOf = (d: Setup, id: string) => d.staff.find((s) => s.id === id)?.nameEn ?? 'Unassigned'
export const catalogFor = (d: Setup) =>
  d.courses.filter((c) => !c.archived && c.plans.some((p) => p.active))
export const editable = (g: Group, d: Setup) =>
  ['OPEN', 'DRAFT'].includes(g.state) && !d.courses.find((c) => c.id === g.courseId)?.archived
export const seasons = ['FALL', 'SPRING', 'SUMMER']
