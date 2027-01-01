// Public JSON types for the first React screens. No server or Prisma imports.
// Consume with "import type" so the frontend never bundles backend code.
export type ApiData<T> = { data: T };
export type ApiFailure = {
  code: "INVALID_REQUEST" | "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT"
    | "PAYLOAD_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "RATE_LIMITED" | "INTERNAL_ERROR";
  error: string;
  fields?: string[];
};
export type Role = "SUPER_ADMIN" | "FACULTY_ADMIN" | "DOCTOR" | "TA" | "STUDENT";
export interface UserProfile {
  id: string;
  email: string;
  nameEn: string;
  nameAr: string;
  role: Role;
  state: "ACTIVE" | "DISABLED" | "INVITED";
  facultyId: string | null;
  programId: string | null;
  employeeNo: string | null;
  student: {
    id: string;
    studentNo: string;
    status: "ACTIVE" | "SUSPENDED" | "DEFERRED" | "TRANSFERRED" | "WITHDRAWN" | "GRADUATED";
    currentProgramId: string;
    currentProgram: { facultyId: string; name: string; faculty: { name: string } };
  } | null;
}

export type LoginRequest = { email: string; password: string };
export interface AdminProgram {
  id: string; facultyId: string; code: string; name: string; active: boolean;
  graduationCredits: number; electiveCredits: number; studentCount: number;
}
export interface AdminFaculty {
  id: string; code: string; name: string; active: boolean;
  unitLabel: "PROGRAM" | "DEPARTMENT"; programs: AdminProgram[];
}
export type DirectoryUser = UserProfile & { createdAt: string };
export type AccountDetails = DirectoryUser & { nextState: UserProfile["state"] | null };
export interface AdminOverview {
  roles: Record<Role, number>;
  states: Record<UserProfile["state"], number>;
  latest: DirectoryUser[];
  emailDomains: string[];
}
export interface AdmissionInput {
  email: string; nameEn: string; nameAr: string; programId: string; admissionYear: number;
}
export type AdmissionResult = { id: string; studentNo: string; email: string; created: boolean };
export interface AdvisingItem {
  id: string; requestedAt: string; exceptionReason: string | null;
  course: { code: string; titleEn: string };
  studentTerm: { student: {studentNo: string; user: { nameEn: string; email: string }} };
  offering: { code: string; facultyTerm: { term: TermRef } };
}
export type MeResponse = { user: UserProfile };
export type RefreshResponse = { accessToken: string; accessExpiresAt: string };
export type LoginResponse = MeResponse & RefreshResponse;
export type AcceptedResponse = { message: string };
export type TermQuery = { termId: string };
export type TermListQuery = Partial<TermQuery> & { limit?: number; offset?: number };
export type TermRef = { id: string; season: "FALL" | "SPRING" | "SUMMER"; startYear: number };
export type Term = TermRef & { startsOn: string; endsOn: string };
export type Course = { code: string; titleEn: string; titleAr: string | null };
export type Section = { id: string; groupCode: string; sectionCode: string };

export interface OfferingItem {
  id: string;
  faculty?: { id: string; name: string };
  termId: string;
  teachingWeeks: number;
  code: string;
  state: "DRAFT" | "OPEN" | "CLOSED" | "CANCELLED";
  course: Course;
  doctor: { nameEn: string };
  facultyTerm: { term: TermRef };
  sections: Section[];
}

export interface RegistrationChange {
  id: string; kind: string; reason: string; status: string; decisionNote: string | null;
}
export interface RegistrationNotice {
  id: string; outcome: string; reason: string | null; createdAt: string; readAt: string | null;
  enrollment: { course: {code: string; titleEn: string} };
}
export interface EnrollmentItem {
  queuePosition?: number;
  changes: RegistrationChange[];
  requestedAt: string;
  reviewedAt: string | null;
  offering: {code: string};
  id: string;
  termId: string;
  offeringId: string;
  sectionId: string | null;
  course: Course;
  credits: number;
  status: "PENDING_REVIEW" | "WAITLISTED" | "ENROLLED" | "DROPPED" | "CANCELLED"
    | "REJECTED" | "WITHDRAWN" | "COMPLETED";
  studentTerm: { term: TermRef };
  decisionNote: string | null;
  publishedAt: string | null;
  percentage: number | null;
  band: { code: string; points: number } | null;
}

export interface RegistrationRequest extends Omit<AdvisingItem, "studentTerm"> {
  studentTerm: { student: { studentNo: string; user: { nameEn: string } } };
  status: "PENDING_REVIEW" | "ENROLLED" | "REJECTED" | "WAITLISTED" | "CANCELLED" | "APPROVED";
  kind: string;
  queuePosition?: number;
  closesAt: string | null;
  credits: number;
  reviewedAt: string | null;
  decisionNote: string | null;
  reviewer: { nameEn:string } | null;
  faculty: {id:string;name:string};
  program: string;
  doctor: string;
  seats: number;
  capacity: number;
  groupState: string;
  registrationClosed: boolean;
}

export interface ScheduleItem {
  id: string;
  termId: string;
  offeringId: string;
  offeringCode: string;
  course: Course;
  kind: "LECTURE" | "TUTORIAL" | "LAB" | "WORKSHOP" | "EXAM";
  room: string;
  weekday: number; // ISO, Monday = 1 and Sunday = 7
  startsAt: string; // HH:mm:ss, Africa/Cairo wall time
  endsAt: string;
  sectionId: string | null;
  section: (Section & { assistantNames: string[] }) | null;
}

export type CreatePost = { sectionId?:string|null; kind: "ANNOUNCEMENT"; title: string; body: string }
  | { sectionId?:string|null; kind: "MATERIAL"; title: string; body?: string; weekNumber: number; url?: string };
export interface CoursePost {
  sectionId: string | null;
  authorName?:string; locked?:boolean;
  id: string;
  weekNumber: number | null;
  fileName: string | null;
  fileType: string | null;
  fileSize: number | null;
  editedAt: string | null;
  revision: number;
  canEdit: boolean;
  parentId: string | null;
  kind: CreatePost["kind"] | "DISCUSSION" | "REPLY";
  title: string | null;
  body: string | null;
  url: string | null;
  publishedAt: string | null;
}
export type CreatedPost = CoursePost & {
  offeringId: string; authorId: string; createdAt: string;
};

export interface RegistrationPreview {
  termId: string;
  checkedAt: string;
  closesAt: string | null;
  dropFrom: string; dropUntil: string; withdrawUntil: string;
  changeKind: "DROP" | "WITHDRAW" | null;
  window: "REGISTRATION" | "ADD_DROP" | "LATE" | "CLOSED";
  creditLimit: number | null;
  enrolledCredits: number;
  remainingCredits: number | null;
  offerings: Array<{
    offeringId: string;
    offeringCode: string;
    course: Course & { credits: number };
    doctor: { nameEn: string; nameAr: string };
    availableSeats: number;
    section: (Section & { availableSeats: number }) | null;
    canWaitlist: boolean;
    eligible: boolean;
    reasons: Array<{ code: string; message: string; messageAr: string }>;
    missingPrerequisites: string[];
  }>;
}

export type TermsResponse = ApiData<Term[]>;
export type OfferingsResponse = ApiData<OfferingItem[]>;
export type EnrollmentsResponse = ApiData<EnrollmentItem[]>;
export type ScheduleResponse = ApiData<ScheduleItem[]>;
export type PostsResponse = ApiData<{ id: string; posts: CoursePost[] }>;
export type CreatePostResponse = ApiData<CreatedPost>;
export type PreviewResponse = ApiData<RegistrationPreview>;
