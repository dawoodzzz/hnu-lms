# HNU API v1

Use `http://localhost:4000/api/v1` for the default React origin
`http://localhost:5173`. Keep both hosts the same for the strict cookie policy.
Health is available at [GET /health](http://127.0.0.1:4000/health) outside the versioned routes.
The default service listens on the local computer only.

## Quick check

From the backend directory, run `npm run demo` while the server is running.
The demo reads the local password from `HNU_DEMO_PASSWORD` and signs out every session it creates.
The addresses below are fictional. Use the local environment file only on the development machine.

| Email | Role | Example access |
| --- | --- | --- |
| superadmin@hnu.test | SUPER_ADMIN | All faculties, programs and users. Creates faculty admins. |
| admin.eng@hnu.test | FACULTY_ADMIN | Engineering programs, staff, students, rosters and account state. |
| admin.cs@hnu.test | FACULTY_ADMIN | Computing only. |
| nour@hnu.test | DOCTOR | Own offerings, attendance, announcements and assigned advising requests. |
| hana.ta@hnu.test | TA | CSE101 section 1 roster and lab attendance. Compare with amr.ta@hnu.test in section 2. |
| 2026-01-03-00001@hnu.test | STUDENT | Own enrollments, published results and course posts. |

## React integration

The [React client](../frontend/README.md) uses a same-origin development proxy for
`/api/v1`. Student profiles include `student.currentProgram.name` and
`student.currentProgram.faculty.name`. A scheduled section includes
`section.assistantNames`, a list of active assistants assigned to that section.
General lectures retain a null section.

Use the [public TypeScript contracts](src/contracts/api.ts) with type-only imports.
They contain no Express, Prisma, or environment dependencies. The
[screen examples](#requests-and-responses-for-react) below use the seeded Engineering student.

Pass the email and password from the form. Keep the returned access token in memory.
Use the same origin and `credentials: "include"` for login, refresh and logout.
Send one refresh request at a time, including across tabs. Replaying an old refresh
token revokes its session. Clear client state on sign-out or a failed refresh.

```ts
const base = "http://localhost:4000/api/v1";

async function signIn(email: string, password: string) {
  const response = await fetch(base + "/auth/login", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error("Sign-in failed");
  if (response.status === 202) return response.json(); // Show the factor challenge before opening the portal.
  const { user, accessToken, accessExpiresAt } = await response.json();
  return { user, accessToken, accessExpiresAt };
}

async function offerings(accessToken: string) {
  const response = await fetch(base + "/offerings", {
    headers: { Authorization: "Bearer " + accessToken },
  });
  if (!response.ok) throw new Error("Cannot load offerings");
  return (await response.json()).data;
}
```

## Account lifecycle

An administrator creates an invitation first. There is no public role picker.
Use `Content-Type: application/json` on writes except for XLSX imports and multipart uploads.
Send `{}` when no fields are listed. Authenticated requests use
`Authorization: Bearer <accessToken>` unless the endpoint explicitly supports a cookie.

| Method and path | Input and result |
| --- | --- |
| POST /auth/activation/request | `email, universityId` where the ID is the student number or employee number. Returns 202 for well-formed requests, including unmatched records. |
| POST /auth/activation/confirm | `email, code, password`. Returns 204 after verification. |
| POST /auth/login | `email, password`. Returns the user, accessToken, accessExpiresAt and a refresh cookie. A protected administrator receives HTTP 202 with `challenge, setup, expiresAt` and no session. |
| POST /auth/mfa/verify | `challenge, code, reset?`. Returns login credentials and, only at pairing, eight recovery codes. Reset requires a recovery code and revokes existing sessions. |
| GET /auth/sessions | Current account’s active sessions. |
| DELETE /auth/sessions/:id | Send an empty JSON object to revoke another session of this account. |
| GET /security | Administrator’s scoped pending count and super administrator’s service health. |
| GET /security/audit | Scoped log with action, limit and offset filters. |
| GET /materials/storage | Doctor’s usage, archived bytes and limit. |
| GET /offerings/:id/posts/:postId/versions | Earlier attachments for the assigned doctor. |
| POST /offerings/:id/posts/:postId/versions/:versionId/restore | Send the current revision to restore a previous attachment. Returns 204 or 409 for a revision conflict. |
| GET /auth/me | Bearer. Returns the current profile and role from PostgreSQL. |
| POST /auth/refresh | Refresh cookie and `{}`. Returns a new access token, expiry and rotated cookie. |
| POST /auth/logout | Bearer and `{}`. Revokes this session and clears the cookie. |
| POST /auth/logout-all | Bearer and `{}`. Revokes every session for this account. |
| POST /auth/password/forgot | `email`. Returns 202. Eligible accounts receive a reset code. |
| POST /auth/password/reset | `email, code, password`. Returns 204 and invalidates existing sessions. |
| POST /auth/password/change | Bearer and `currentPassword, password`. Returns 204 and invalidates existing sessions. |

New passwords must be 12–128 characters. Codes are eight-digit strings, including
leading zeroes, valid once for 10 minutes. Get them from [Mailpit](http://127.0.0.1:8025)
during development. Each new code replaces the previous one. Passwords are
salted with scrypt. The database stores digests for codes and refresh tokens.
Access tokens last up to 15 minutes. The refresh cookie is HttpOnly, SameSite
Strict, scoped to `/api/v1/auth` and Secure in production. Session lifetime is
seven days from sign-in. Disabling an account revokes all its sessions.

## Administration

All routes below start with `/admin` and require an administrator. Faculty admins
are restricted to their faculty, including the current program of a student.
They cannot manage another administrator, promote themselves or assign roles
outside their scope. No route grants SUPER_ADMIN.

| Method and path | Input or result |
| --- | --- |
| GET /admin/overview | Scoped role and account-state totals, five latest accounts and allowed university email domains. |
| GET /admin/faculties | Visible faculties with their programs, credit requirements and current student counts. |
| POST /admin/faculties | Super admin only. `code, name, unitLabel?` where the label is PROGRAM or DEPARTMENT. |
| POST /admin/programs | `facultyId, code, name, graduationCredits, electiveCredits`. Codes have two digits from 01 to 99. |
| GET /admin/academic/imports?facultyId=… | Latest 100 curriculum and prior-record batches visible to this administrator. |
| GET /admin/academic/imports/:id | Reviewed snapshot and source references. Faculty scope is enforced. |
| POST /admin/academic/imports/preview | Send an object with a package property. Read the valid flag, fingerprint, preview token, totals and record outcomes. This does not write data. |
| POST /admin/academic/imports/apply | Supply the same package, the preview token and confirmed set to true. Atomic and idempotent per program, cohort, kind and version. |
| GET /admin/academic/scales?facultyId=… | Available grade scale versions and numeric defaults. |
| POST /admin/academic/scales?facultyId=… | Create a new scale using an array of code, minPct and points rows in descending grade order. |
| GET /me/prior-attempts | Student’s own published imported attempts with original and equivalent course codes, term and grade scale. |
| GET /admin/users | Visible user profiles, creation dates and filtered total. Supports directory filters and pagination. |
| GET /admin/users/:id | One scoped user profile. The server supplies the allowed nextState or null for a protected account. |
| POST /admin/staff | `email, nameEn, nameAr, employeeNo, facultyId, programId?, role`. DOCTOR or TA. Only the super admin can invite FACULTY_ADMIN. |
| POST /admin/students | `email, nameEn, nameAr, programId, admissionYear`. Returns the student record ID and assigned number. |
| POST /admin/students/import/preview | Accepts the import format, checks field values, duplicate emails in the file and active program scope. Returns parsed rows without saving them. |
| POST /admin/students/import | Array of student inputs or a raw XLSX file. All rows are processed in one transaction. |
| PATCH /admin/users/:id/state | `state, reason`. Use DISABLED to suspend login. Restore verified users to ACTIVE and unverified users to INVITED. |

The directory returns `{ data, total }`. Supply any combination of `q`, `role`, `state`,
`facultyId`, `programId`, `limit` and `offset`. Search covers Arabic and English names,
university emails, staff IDs and student numbers. The role filter also accepts
`TEACHING` for doctors and teaching assistants together. Each filter narrows the
actor's existing scope. Status changes check that scope again on the server.

For admission, get the program UUID from `GET /admin/faculties` and send a record like this.

```json
{
  "email": "example.student@hnu.test",
  "nameEn": "Example Student",
  "nameAr": "طالب تجريبي",
  "programId": "<program UUID from the faculties response>",
  "admissionYear": 2026
}
```

The server assigns `YYYY-FF-PP-NNNNN`. An identical admission returns the existing number.
A conflicting identity returns 409. Use the assigned number as `universityId`
along with that email for activation. The admission response's `id` is a student ID.
For account changes, use the user ID from `GET /admin/users`.

For XLSX, send the file itself as
`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`.
The first sheet must have exactly these headers in order.

```text
email | nameEn | nameAr | programId | admissionYear
```

Use numeric admission years and at most 200 records. Limits are 128 KiB for JSON,
512 KiB for workbook uploads, 100 archive entries and 4 MiB expanded.

## Academic setup

Use an authenticated administrator session. All routes under `/admin/academic` require a `facultyId`
query parameter. Super administrators can select any faculty. A faculty administrator's
selection and each referenced record are checked on the server. See the
[workflow and permissions](../docs/HNU-Academic-Management.md).

| Method and path | Purpose |
| --- | --- |
| PATCH /admin/faculties/:id | Super admin edits name and unitLabel. |
| PATCH /admin/programs/:id | Edit name, graduationCredits and electiveCredits in scope. |
| PATCH /admin/users/:id/profile | Edit nameEn and nameAr. For doctors and TAs, programId may reference an active local program or be null. Protected accounts follow the account-state rules. |
| GET /admin/academic?facultyId=…&termId=… | Calendar, faculty policies, levels, teaching staff, course plans, prerequisites and groups with sections and weekly meetings. Omit termId to load the calendar without groups. |
| GET /admin/academic/students?facultyId=…&termId=… | Student terms and current enrollments. Optional programId, q, limit and offset. Returns rows and total. |
| GET /admin/academic/registration-options?facultyId=…&studentTermId=… | Eligibility, sections, seats and reasons for the selected student. Restricted to the home faculty. |
| POST /admin/academic/{action}?facultyId=… | Write one action from the table below. Returns data.id and, for placements, data.count. |

For create and edit operations, send the full form and include the existing row's `id` when editing.
Dates use YYYY-MM-DD, local date-times use YYYY-MM-DDTHH:mm and weekly hours use HH:mm in Cairo.
Use null for an empty nullable field. The reference payloads run in [the API tests](tests/setup-academic.mjs).

| Action | Body and behavior |
| --- | --- |
| terms | startYear, season, startsOn, endsOn. Super admin only. Dates lock after first faculty configuration. |
| policies | termId, registerFrom, registerUntil, addDropFrom, addDropUntil, lateUntil, withdrawUntil, lowCutoff, highCutoff, lowLimit, standardLimit, highLimit, entrantLimit, allowImprovement, scaleVersion. Upsert by faculty and term. |
| levels | programId, number, label, minCredits. Both number and threshold are unique within the program. |
| courses | code, titleEn, titleAr, credits, lectureHours, labHours, tutorialHours, workshopHours, requiredIds. Include programId on creation. Prerequisites cannot form a cycle. |
| plans | programId, courseId, levelId, season, category, mandatory, active. Upsert by program and course. |
| groups | courseId, facultyTermId, doctorId, capacity, code, state. |
| sections | offeringId, sectionCode, programId, capacity, taIds. Null programId shares a section. |
| meetings | offeringId, sectionId, room, kind, weekday (Monday 1 through Sunday 7), startsAt, endsAt. Null sectionId targets the group. |
| remove-meeting | id, offeringId. Meetings with attendance are protected. |
| placements | studentIds, facultyTermId, levelId, standing, advisorId, groupCode, sectionCode, overrideReason. Up to 200 new records for a single program or one existing record. |
| enroll | studentTermId, offeringId. Rechecks eligibility and reserves a seat in the same transaction. |
| archive | entity (term, facultyTerm or course), id, archived. Archiving closes open and draft groups. Restoring retains closed status. |

## Academic access

| Method and path | Scope |
| --- | --- |
| GET /offerings | Optional `termId`. Administrators by faculty, doctors by offering ownership, TAs by section assignment and students by enrolled or completed courses. |
| GET /offerings/:id/roster | Administrators, owning doctor or assigned TA. TAs see their sections only. Faculty admins only see students from their own faculty, including in shared courses. |
| GET /sections/:id/roster | Same restrictions at section level. |
| GET /me/enrollments | Optional `termId`. Student only. Own attempts, statuses and published results. |
| GET /me/terms | Student only. Terms with a record for the signed-in student, newest first. |
| GET /me/schedule?termId=… | Student only. Complete weekly schedule for one of the student's own terms. |
| GET /me/registration-preview?termId=… | Student only. Read-only eligibility for open offerings on the student's plan. Optional `offeringId` scopes the preview to one offering. |
| GET /advising/requests | Read-only legacy list. An assigned doctor sees only exceptional requests carrying a reason. Administrative decisions use the endpoints below. |
| GET /offerings/:id/posts | Published posts in this teaching group with attachment metadata, week, revision and canEdit. |
| POST /offerings/:id/posts | Assigned doctor on an open offering. Send ANNOUNCEMENT with title and body, or a weekly MATERIAL as below. |
| PATCH /offerings/:id/posts/:postId | Update your own material in its original open group using the current revision. |
| GET /auth/materials/:offeringId/:postId/file | Read the current attachment under the same group permissions. Supports HEAD, byte ranges and `?download=1`. |
| GET /meetings | Owning doctor or assigned section TA. |
| PUT /meetings/:id/attendance | Same scope. Send `enrollmentId, heldOn, mark`. Date is YYYY-MM-DD on the scheduled weekday. Mark is PRESENT, LATE, ABSENT or EXCUSED. |

Most list routes accept `limit` (1–100, default 30) and `offset` (default 0).
Resource endpoints return `{ data }`. Login and session operations keep their
dedicated shapes. Code requests return 202 with `{ message }`. A 204 response is
empty. Check `response.status` before attempting to parse JSON.

### Term and schedule rules

Pass `term.id` from the term selector. Omit `termId` for the original all-term
lists. On both lists the optional filter intersects the caller's permissions
**before** offset and limit. An empty match returns 200 and `{ "data": [] }`.
The result includes the top-level `termId` on each row as well as the nested
term summary. Use the enrollment ID for an attempt and the offering ID for
the content page. A single course code may refer to several attempts or offerings.

Schedule requires exactly one UUID `termId` and accepts no student ID. It returns
404 for a term with no record for the caller and 200 with an empty array for a
known term with no qualifying meetings. Only ENROLLED rows in OPEN or CLOSED
offerings contribute. General meetings have null section fields. Section meetings
come from the actual enrollment assignment. All rows are returned in ISO weekday
order (Monday 1 through Sunday 7), then start, end and meeting ID.

### Wire formats

- Credits, grade percentages, grade points and program credit targets are JSON
  numbers. Preserve zero as a valid grade. Unpublished results have null
  `publishedAt`, `percentage` and `band`. A published special grade can have a
  band and no numeric percentage.
- All timestamps are ISO 8601 strings. For calendar dates such as `startsOn`,
  use the date part without converting to the viewer's time zone.
- Weekly times on `/me/schedule` and staff `/meetings` are `HH:mm:ss` in
  Africa/Cairo. Display `startsAt.slice(0, 5)` for minutes. Do not pass the
  string to `new Date()`. Both time-only and numeric formats replace previous
  placeholder timestamps and decimal strings in the affected endpoints.

### Errors

Read `code` for branching, `error` for the fallback message and optional `fields`
for invalid input paths. Handle 401 from a protected call with one coordinated
refresh. A failed login or refresh must not start a retry loop.

| HTTP | Code |
| --- | --- |
| 400 | INVALID_REQUEST |
| 401 | UNAUTHORIZED |
| 403 | FORBIDDEN |
| 404 | NOT_FOUND |
| 409 | CONFLICT |
| 413 | PAYLOAD_TOO_LARGE |
| 415 | UNSUPPORTED_MEDIA_TYPE |
| 429 | RATE_LIMITED |
| 500 | INTERNAL_ERROR |

For example, `GET /me/schedule` without the required parameter returns 400.

```json
{ "code": "INVALID_REQUEST", "error": "Invalid input.", "fields": ["termId"] }
```

## Course registration

Every student submission needs a decision from a super administrator or the student's home faculty administrator. A teaching assignment, section or advisor assignment grants no decision rights. A course can be hosted by a different faculty if the student's plan includes it.

| Method and path | Input and effect |
| --- | --- |
| POST /me/registration-requests | Student sends `termId` and `offeringId`. Include a nonblank `reason` of up to 500 characters during late registration. A 201 response contains the new pending enrollment. Identity, section, credits and timestamps come from the server. |
| GET /me/enrollments?termId=… | Includes offering.code, requestedAt, reviewedAt, decisionNote and current status. Rejected attempts stay visible after resubmission. |
| GET /admin/registration-requests | Filter by status (PENDING_REVIEW by default, ENROLLED for approved requests, REJECTED for declined requests), optional facultyId, limit and offset. Direct enrollments have no review date and are excluded from the approved request list. |
| POST /admin/registration-requests/:id/decision | Send `{"decision":"APPROVE"}` with an optional note, or `{"decision":"REJECT","note":"Reason visible to the student"}`. The note limit is 500 characters. |
| POST /admin/academic/enroll?facultyId=… | Send studentTermId and offeringId to register a student directly. A pending request for the same course must be handled in Requests. |

Requests do not grant access, consume seats or add credits. The existing partial unique index
prevents multiple live attempts for one course and student term, including different groups.
The decision updates the original request and records an audit event in one transaction.
On approval, recheck the home registration window, student, active plan, prerequisites, load,
repeat policy, timetable and capacity, ignoring only the pending request being decided.
Select the section at approval time. Direct enrollment and approval take the same exclusive
transaction lock as academic changes. Submissions use a shared lock. A changed eligibility
rule or an already decided request can return 409. A closed or out-of-scope offering can
return 404. Rejection needs a reason and is possible after the window closes.

### Advanced registration

The preview also returns `closesAt`, `dropFrom`, `dropUntil`, `withdrawUntil`, `changeKind`
and each group's `canWaitlist`. Times are instants displayed in Africa/Cairo. Intervals
include their start and exclude their end. A student may cancel a pending or waiting
request even after registration closes. Only an approved change releases a confirmed seat.

| Method and path | Contract |
| --- | --- |
| POST /me/registration-requests | Add `requestKey` (UUID) to safely retry. Set `waitlist: true` only when the group allows it. The waiting row has no section or credit load. |
| POST /me/registration-requests/:id/cancel | Send an empty object. Repeating a successful cancellation returns the saved state. |
| POST /me/registration-requests/:id/changes | Send `kind` (DROP or WITHDRAW), a nonblank `reason` and a UUID `requestKey`. Only one change may be pending per confirmed enrollment. |
| GET /me/enrollments | Includes change history and waiting position when applicable. |
| GET /me/registration-requests/notices | Filter by termId, limit and offset. Decisions become visible at commit. |
| POST /me/registration-requests/notices/:id/read | Marks only the owner's notice as read. |
| GET /admin/registration-requests | Adds `kind` (ADD, DROP or WITHDRAW), termId, q, WAITLISTED and CANCELLED filters. Returns `total` and a page of `data`. ENROLLED selects approved changes. |
| GET /admin/registration-requests/counts | Counts adds, drops, withdrawals and waiting students. Accepts facultyId and termId. |
| POST /admin/registration-requests/:id/change-decision | Use the change ID. Both APPROVE and REJECT need a decision note (1–500 characters). |
| GET /admin/registration-requests/terms/:id/report | Faculty-term ID. Checks seats, group and section rosters, meetings, TAs, student exceptions, pending and stale work, delivery retries and lock timings. |
| POST /admin/registration-requests/terms/:id/extension | A single documented extension. Send integer `hours` (1–168) and `reason` (3–500 characters). It starts after the last registration window and cannot exceed the withdrawal deadline. |
| POST /admin/registration-requests/groups/:id/waitlist | Hosting administrator sets boolean `enabled` for the offering. Resolve existing waiting requests before disabling. |
| GET /offerings/feed/posts | A combined, paginated feed with the same offering and publication permissions as the individual post endpoints. |

Review waiting students through the existing decision endpoint in order of queue time and ID.
Earlier pending requests retain priority. Admission requires the same eligibility checks
as direct registration. Neither a free seat nor a mail retry causes automatic enrollment.
The faculty that owns the student makes the decision even when another faculty hosts the class.
An identical retry by the original reviewer returns success. A conflicting review returns 409.
Drop approval retains the old attempt. Withdrawal approval publishes the scale's W band
with no percentage. An unconfigured W is excluded from registration GPA calculations.

One notice is committed per decision. The application claims due deliveries, sends only
a generic sign-in reminder, and backs off after SMTP failures for up to 24 hours between
retries. Mail delivery is at least once. A crash after SMTP acceptance may duplicate the
email, while the academic decision and the in-app notice stay unique.

## Student registration preview

Use the student access token for both requests. Pass the `id` of a term returned by
`GET /me/terms`. The server determines the student and the time. Unknown query
parameters return 400. A missing student term or an individually requested offering
outside the term or program returns 404. The existing `GET /offerings` route remains
limited to the student's confirmed and completed courses.

```ts
const headers = { Authorization: "Bearer " + accessToken };
const response = await fetch(base + "/me/terms", { headers });
if (!response.ok) throw new Error("Cannot load student terms");
const { data: [term] } = await response.json();
if (term) {
  const url = base + "/me/registration-preview?termId=" + encodeURIComponent(term.id);
  const result = await fetch(url, { headers });
  if (!result.ok) throw new Error("Cannot preview registration");
  const { data } = await result.json();
  for (const item of data.offerings) {
    console.log(item.course.code, item.eligible, item.missingPrerequisites,
      item.reasons.map(reason => reason.messageAr));
  }
}
```

The response includes `termId`, `checkedAt`, `window`, `creditLimit`, `enrolledCredits`,
`remainingCredits` and `offerings`. Each offering includes its ID, course, doctor,
available seats, a suggested section when applicable, the eligibility flag and
an array of reasons with stable `code`, `message` and `messageAr` fields.
`MISSING_PREREQUISITE` lists outstanding course codes in `missingPrerequisites`.

The home faculty sets the load and registration dates, even for shared courses.
Registration and add/drop windows include the start instant and exclude the end.
A late-only period returns `LATE_REVIEW_REQUIRED`. An unknown load stays null.
Full or unavailable sections, a closed window, missing schedules, an existing
attempt, timetable conflicts and disabled improvements can all prevent eligibility.
Counts and section suggestions are snapshots. The preview never modifies an
enrollment, queue or seat. Both enrollment paths recheck availability.

## Requests and responses for React

All paths below are relative to `http://localhost:4000/api/v1`. The examples use the
fictional Fall 2026 records. Lists show one representative item. Fetch the IDs
from the API for each account. Never include the demo password or a token in a bundle.

### Sign in and restore a session

`POST /auth/login` with JSON

```json
{
  "email": "2026-01-03-00001@hnu.test",
  "password": "<entered password>"
}
```

The 200 response sets the HttpOnly cookie and returns the following shape.
`GET /auth/me` returns just the `user` property. `POST /auth/refresh` takes `{}`
with credentials and returns just `accessToken` and `accessExpiresAt`.

```json
{
  "accessToken": "<access token>",
  "accessExpiresAt": "2026-12-25T12:15:00.000Z",
  "user": {
    "id": "1ddd40cc-f0f1-8215-ae6d-cfab2871b207",
    "email": "2026-01-03-00001@hnu.test",
    "nameEn": "Farah Ashraf",
    "nameAr": "فرح أشرف",
    "role": "STUDENT",
    "state": "ACTIVE",
    "facultyId": null,
    "programId": null,
    "employeeNo": null,
    "student": {
      "id": "6b20efc3-c8c1-84a1-aed3-fbf3c717c880",
      "studentNo": "2026-01-03-00001",
      "status": "ACTIVE",
      "currentProgramId": "605ad84a-270a-84cc-a220-721c76977e36",
      "currentProgram": {
        "facultyId": "64068c53-0463-8315-afea-266f279e811d"
      }
    }
  }
}
```

### Term selector

`GET /me/terms` returns 200. If the list is empty, display a no-terms state.

```json
{
  "data": [
    {
      "id": "9a459fdd-d270-8433-a301-50a3395712b8",
      "startYear": 2026,
      "season": "FALL",
      "startsOn": "2026-09-20T00:00:00.000Z",
      "endsOn": "2027-01-21T00:00:00.000Z"
    }
  ]
}
```

### Courses and grades

`GET /me/enrollments?termId=9a459fdd-d270-8433-a301-50a3395712b8` returns 200.
Display current registrations separately from completed attempts and waiting requests.

```json
{
  "data": [
    {
      "id": "ec808b7e-8a87-8cb6-a482-aa5cea7ffeec",
      "status": "ENROLLED",
      "credits": 3,
      "offeringId": "8ffeff6b-ced5-8c24-af75-c59784aacee7",
      "sectionId": "5ad80c50-3efd-8a1c-ad3b-7ccd36208b16",
      "course": { "code": "CSE101", "titleEn": "Programming I", "titleAr": "برمجة ١" },
      "decisionNote": null,
      "studentTerm": {
        "term": { "id": "9a459fdd-d270-8433-a301-50a3395712b8", "season": "FALL", "startYear": 2026 }
      },
      "publishedAt": null,
      "percentage": null,
      "band": null,
      "termId": "9a459fdd-d270-8433-a301-50a3395712b8"
    }
  ]
}
```

`GET /offerings?termId=9a459fdd-d270-8433-a301-50a3395712b8` returns 200.
Join the enrollment's `offeringId` to the offering's `id`.

```json
{
  "data": [
    {
      "id": "8ffeff6b-ced5-8c24-af75-c59784aacee7",
      "code": "A",
      "teachingWeeks": 18,
      "state": "OPEN",
      "course": { "code": "CSE101", "titleEn": "Programming I", "titleAr": "برمجة ١" },
      "facultyTerm": {
        "term": { "id": "9a459fdd-d270-8433-a301-50a3395712b8", "season": "FALL", "startYear": 2026 }
      },
      "doctor": {
        "nameEn": "Nour Samir"
      },
      "sections": [
        {
          "id": "5ad80c50-3efd-8a1c-ad3b-7ccd36208b16",
          "groupCode": "A",
          "sectionCode": "1"
        }
      ],
      "termId": "9a459fdd-d270-8433-a301-50a3395712b8"
    }
  ]
}
```

### Weekly schedule

`GET /me/schedule?termId=9a459fdd-d270-8433-a301-50a3395712b8` returns 200.
The example shows the assigned lab. This student also has two general lectures.

```json
{
  "data": [
    {
      "termId": "9a459fdd-d270-8433-a301-50a3395712b8",
      "course": { "code": "CSE101", "titleEn": "Programming I", "titleAr": "برمجة ١" },
      "offeringId": "8ffeff6b-ced5-8c24-af75-c59784aacee7",
      "offeringCode": "A",
      "id": "ec6604ff-0690-8842-a3e3-074e59dff4ec",
      "room": "LAB-01",
      "weekday": 3,
      "startsAt": "09:00:00",
      "endsAt": "11:00:00",
      "kind": "LAB",
      "sectionId": "5ad80c50-3efd-8a1c-ad3b-7ccd36208b16",
      "section": {
        "id": "5ad80c50-3efd-8a1c-ad3b-7ccd36208b16",
        "groupCode": "A",
        "sectionCode": "1"
      }
    }
  ]
}
```

### Course feed and announcements

`GET /offerings/8ffeff6b-ced5-8c24-af75-c59784aacee7/posts` returns 200.
An empty feed retains the offering ID and returns `posts: []`.

```json
{
  "data": {
    "id": "8ffeff6b-ced5-8c24-af75-c59784aacee7",
    "posts": [
      {
        "id": "992744b0-9643-8e3c-ab13-d7750491328a",
        "parentId": null,
        "kind": "ANNOUNCEMENT",
        "title": "Welcome to Programming I",
        "body": "Bring your laptop to the first lab.",
        "weekNumber": null,
        "revision": 1,
        "canEdit": false,
        "fileName": null,
        "fileSize": null,
        "fileType": null,
        "editedAt": null,
        "url": null,
        "publishedAt": "2026-09-20T00:00:00.000Z"
      }
    ]
  }
}
```

The owning doctor can send `POST /offerings/8ffeff6b-ced5-8c24-af75-c59784aacee7/posts` with JSON

```json
{
  "kind": "ANNOUNCEMENT",
  "title": "Lab notes",
  "body": "The lab notes are available."
}
```

Example 201 response

```json
{
  "data": {
    "id": "24d3d7e6-0289-4fdd-b435-c4df34558d66",
    "createdAt": "2026-12-25T12:00:00.000Z",
    "offeringId": "8ffeff6b-ced5-8c24-af75-c59784aacee7",
    "authorId": "b77179c6-0fec-8678-ae6d-c2ca2f374584",
    "parentId": null,
    "kind": "ANNOUNCEMENT",
    "title": "Lab notes",
    "body": "The lab notes are available.",
    "weekNumber": null,
    "revision": 1,
    "canEdit": false,
    "fileName": null,
    "fileSize": null,
    "fileType": null,
    "editedAt": null,
    "url": null,
    "publishedAt": "2026-12-25T12:00:00.000Z"
  }
}
```

### Weekly materials

Use the offering ID from `GET /offerings`. The offering identifies a course, term and teaching group.
Everyone enrolled in that group shares materials across its lab sections. Completed enrollments
retain read access. Waitlisted, pending, dropped and withdrawn enrollments grant no access.
To publish to two groups, create two independent materials, one under each offering.

Send JSON for text or links, or multipart FormData with one optional `file` field. Preserve
the bearer header and let the browser set the multipart boundary. For example, send this JSON
to `POST /offerings/:id/posts`.

```json
{
  "kind": "MATERIAL",
  "title": "Loops and iteration",
  "weekNumber": 3,
  "url": "https://example.edu/loops",
  "body": "Read before the lab."
}
```

`weekNumber` ranges from 1 to the offering's `teachingWeeks`. A title and at least one of
notes, HTTP(S) link or file are required. Responses contain the display name, size in bytes
and MIME type of the attachment. Storage keys are private.

For PATCH include `kind`, `title`, `weekNumber` and the latest `revision`. Omitted notes, link and file
stay unchanged. Empty strings clear notes or a link. Send a new attachment to replace the old one
or `removeFile=true` to detach it. On 409 reload the current material before editing again.
The offering and author cannot change. Only the author assigned to the open offering may edit.

File reads accept an access token or the active HttpOnly session cookie for native PDF, download
and video controls. Each read checks the session and offering scope. Browsers can request byte ranges.
Use a same-origin API proxy with the default cookie path. See the [storage notes](README.md#material-storage).

### Registration preview

`GET /me/registration-preview?termId=9a459fdd-d270-8433-a301-50a3395712b8&offeringId=81820953-dc18-86a3-abe9-614f344e5048`
returns 200. Each reason has its own code and both display languages.
The checked time, window and seat counts depend on when the request runs.

```json
{
  "data": {
    "termId": "9a459fdd-d270-8433-a301-50a3395712b8",
    "window": "CLOSED",
    "checkedAt": "2026-12-25T12:00:00.000Z",
    "creditLimit": 18,
    "enrolledCredits": 6,
    "remainingCredits": 12,
    "offerings": [
      {
        "offeringId": "81820953-dc18-86a3-abe9-614f344e5048",
        "offeringCode": "A",
        "course": {
          "code": "CSE102",
          "titleEn": "Programming II",
          "titleAr": "برمجة ٢",
          "credits": 3
        },
        "doctor": {
          "nameEn": "Nour Samir",
          "nameAr": "نور سمير"
        },
        "availableSeats": 12,
        "section": null,
        "eligible": false,
        "reasons": [
          {
            "code": "WINDOW_CLOSED",
            "message": "Registration is closed.",
            "messageAr": "التسجيل مغلق."
          },
          {
            "code": "MISSING_PREREQUISITE",
            "message": "Pass all prerequisites first.",
            "messageAr": "يجب اجتياز جميع المتطلبات السابقة أولًا."
          }
        ],
        "missingPrerequisites": [
          "CSE101"
        ]
      }
    ]
  }
}
```

## Deployment boundary

The local setup uses synthetic records and an isolated SMTP inbox. For deployment,
use a separate database, new secrets, a verified university domain allowlist,
a permitted HTTPS origin, a same-site API host and authorized SMTP credentials.
Keep the demo seed and Mailpit local. The current rate limits are in process.
Configure trusted proxies and a shared limiter before running multiple API replicas.
Administrators can enroll directly or review requests, waitlists, drops and withdrawals.
See the final results routes below for publication and graduation checks.

## Teaching and assessment

All routes use the existing `/api/v1` prefix and a signed-in principal. In the table,
`G` means `/teaching/:offeringId` and `T` means `G/items/:assessmentId`. IDs are UUIDs.
Use the offering returned by `GET /offerings` for the selected term and group.
Write conflicts return 409. Reload and review the new revision before resubmitting.

| Route | Access and body |
| --- | --- |
| GET G | Own group. Returns server time, plan state, revision and activities. Students receive published items with their own receipts and released marks. Only the doctor receives draft items and plan history. |
| POST G/plan | Doctor. Send `revision` and `action` of SAVE with item, REMOVE with id, PUBLISH, REOPEN with reason, or FREEZE. |
| GET G/attendance | Own marks for students. Doctor, assigned TA or scoped administrator receives the authorized register, dated marks and change history. |
| POST G/attendance | Doctor or assigned TA. Send `meetingId, heldOn, rows` with enrollmentId, previous and mark on each row. Use null for a missing previous mark. Include reason for any correction, including on the original single-row PUT route. |
| POST T/submit | Enrolled student. Multipart with requestKey (new UUID for each version, unchanged on retry), version (last receipt number, initially 0), response and/or file. Returns a receipt with id, version and time. |
| GET G/submissions/:receiptId/file | Authenticated attachment for its owner or assigned teaching staff. |
| POST T/quiz | Enrolled student. START creates or resumes one attempt. SAVE and SUBMIT also require the last revision and an array of answers with questionId and response. Both return the new revision. |
| GET T/roster | Teaching staff, filtered to assigned sections for a TA. |
| POST T/grade | Teaching staff. Send enrollmentId, revision (0 if new), feedback and score, or marks with questionId and awarded for every quiz question. |
| POST T/release | Doctor. Send resultId and reviewed revision. The score must exist. |
| POST G/discussions | Doctor can OPEN with title and body, LOCK or UNLOCK with postId, or HIDE with postId and reason. Participants can REPLY with parentId and body. Read through course posts. |
| GET /me/teaching-notices?termId=… | Student. Term-scoped deadlines and result notifications with read state. |
| POST /me/teaching-notices/read | Student. Send termId and key from the current list. |

A plan item accepts optional id, title, instructions, kind, weight and maxScore.
For ASSIGNMENT, PROJECT and QUIZ supply opensAt, dueAt and closesAt in Cairo
local minutes or ISO 8601 with offset. EXAM, PRACTICAL, ATTENDANCE and OTHER
are manually marked. QUIZ adds timeLimitMin and questions with prompt, points,
kind, optional choices and answerKey. MULTIPLE_CHOICE requires distinct choices and
one matching key. TRUE_FALSE uses the strings `true` and `false`. SHORT_ANSWER uses
trimmed, normalized, case-insensitive equality. WRITTEN has no key.
Student keys require both a released result and a closed quiz.
For a complete example see [the lifecycle tests](tests/teaching.mjs).

## Academic results and graduation

The following endpoints are relative to `/api/v1/results`. They require a signed-in
principal. Records are always scoped on the server. Downloads use the authorized
records already returned to the portal and omit private notes, contacts and credentials.

| Endpoint | Purpose |
| --- | --- |
| GET /terms | Available faculty terms for an administrator or doctor. The row id is the faculty policy id. |
| GET /roster?termId=…&facultyId=… | Results, released contributions, review history and current revision by teaching assignment or home faculty. |
| POST /decisions | Doctor sends SUBMIT with enrollmentId, current integer version (initially 0) and source. WEIGHTED uses released marks. MANUAL requires percentage and reason. SPECIAL requires special and reason. All corrections require reason. |
| POST /decisions | Faculty or university administrator sends APPROVE, RETURN or PUBLISH with enrollmentId and revisionId. RETURN requires reason. Each action rechecks state in the write transaction. |
| GET /advisees?termId=…&facultyId=… | Doctor's current, explicitly assigned students. Advising confers no publication rights. |
| GET /transcript?termId=…&studentId=… | Published attempts up to the selected term, GPA, progress and outstanding requirements. Students omit studentId. Advisors require both identifiers. |
| GET /reports/:facultyTermId | Authorized administrators receive attendance, seats, at-risk students, requests, operations, program requirements, settlement checks and subsequent terms. |
| POST /rules | Administrators send program id, reason and rules with minGpa and six elective quotas. Quotas must reconcile to the program target and available courses. |
| POST /terms | CLOSE with faculty policy id and reason checks unresolved work and locks the policy. PLACE with closed id, nextId and studentIds places up to 250 selected students in a later open term without overwriting existing assignments. |

Special grades use the scale version assigned to the student's faculty term.
The scale creation endpoint still accepts its original numeric band array. It also
accepts an object with bands plus DE and Abs set to PENDING, EXCLUDE or COUNT.
The latter counts the attempt with zero points. W is handled by the withdrawal
workflow. Final grade notices and corrections use the teaching inbox with an
empty taskId and link to the student's grades page.
See [end-to-end scenarios](tests/results.mjs) and the [operator guide](../docs/HNU-Phase6-Results.md).

## University Gemini connection and one-student grading

Super Admin only. GET `/api/v1/admin/grading` returns `configured` and `model`. POST to that path with `{"action":"test"}` to verify the stored credential against a fictional question. Use action `replace` with a `key` string to test and atomically replace the university credential. No response includes the key. A stored key does not guarantee current quota or connectivity.

All routes below are relative to `/api/v1/teaching/:id/items/:task/ai`. The assigned doctor can use them on published assignments. Writes also require an open, unarchived offering and term. Other roles receive 403. An unrelated doctor cannot read files or data from the offering.

| Method and path | Meaning |
| --- | --- |
| GET `/guides` | Read the doctor's immutable versions, newest first. Storage keys are excluded. |
| POST `/guides` | Send JSON or multipart with a JSON `payload` and one optional `file` (PDF, 50 MB). Include the last `version` (0 initially), `instructions`, `questions` and `confirmed: true`. Each question has a label, points and criteria with labels and points. Omitted attachments carry over unless `removeFile` is true. |
| GET `/guides/:guide/file` | Download that version's private reference PDF. |
| GET `/review/:enrollment` | Read the latest PDF metadata, eligibility, current guide and result revision, latest proposal and any conflict. |
| POST `/start` | Send `guideId`, `enrollmentId`, `submissionId`, result `revision` and unique `requestKey`. Also require `anonymousDemo: true` after verifying that all content is fictional and anonymous. The worker requests a Gemini suggestion outside the grade transaction. The API checks each criterion, recomputes the total and revalidates the snapshot before saving. Unavailable grading returns 503 and changed or unreadable work returns 409. |
| POST `/items/:proposal` | Send the proposal's `revision` and `action`. SAVE stores a private score. REJECT discards the suggestion. PUBLISH requires a score and `confirmed: true`, then grades and releases in one transaction. |

The review remains private until publication. Existing manual marks, changed submissions, stale guide versions and final-result locks block publication. An identical publication retry returns the original receipt. See [the Gemini pilot walkthrough](../docs/HNU-Grading-Simulation.md).

## Doctor's Excel export

`GET /api/v1/teaching/:offeringId/export.xlsx` downloads a private Excel workbook for the selected course group and term. Only its assigned doctor can export it. Other roles receive 403 and another doctor's group returns 404. Each successful export records an `export_course` audit event. The endpoint allows 30 requests per doctor in 10 minutes.

The workbook contains enrolled and completed students. **Students** shows contact and program details, the weighted total, published result and attendance rate. **Grades** shows one row per student and assessment, including draft and unreleased status. **Attendance** shows totals and dated session marks. Excused, skipped and unmarked classes are excluded from the rate. A blank score is different from a recorded zero. The workbook excludes feedback, student answers, check-in details and credentials.

## Dated attendance

The following paths are relative to `/api/v1/teaching/:offeringId/attendance`. All calls require a signed-in user. The group, meeting and enrollment are checked server-side.

| Request | Behavior |
| --- | --- |
| GET | Returns the scoped roster, marks, dated sessions, campus status and review decisions. Students see only their own data. Skipped dates exclude saved marks from reports. |
| POST | Save changed manual rows with meetingId, heldOn, revision, rows and a reason for corrections. A row includes enrollmentId, previous and mark. |
| POST /session | Assigned staff send meetingId, heldOn, revision (0 for a new register) and action. SMART needs minutes and lateAfter (null disables late arrivals). SKIPPED needs confirm. MANUAL and END preserve saved marks. |
| POST /qr | Assigned staff submit sessionId. Response includes a QR image, token, serverTime, expiresAt, endsAt and optional lateAt. Times here are milliseconds. Do not cache or log the payload. |
| POST /check-in | Enrolled students submit sessionId, token and position with latitude, longitude, accuracy in metres and timestamp in milliseconds. A missing fix uses token and unavailable=NO_LOCATION. A camera issue uses unavailable=NO_CAMERA without a token. These requests can only flag a review. |

The check-in response contains mark, decision and at. A null mark requires a retry or staff action. Existing marks take priority over retries. A closed window, invalid QR or stale edit returns 409. Refresh before editing again. See the [smart attendance guide](../docs/HNU-Smart-Attendance.md).
