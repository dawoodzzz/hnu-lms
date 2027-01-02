# HNU university portal

The sign-in page uses the university seal and a local copy of the [campus image](https://www.hnu.edu.eg/_next/image?q=75&url=https%3A%2F%2Fres.cloudinary.com%2Fdjf2a6euo%2Fimage%2Fupload%2Fv1781468214%2Fprograms%2Fimages%2Fqwmxvgasras3ugnebmzv.jpg&w=2048) published by [Helwan National University](https://www.hnu.edu.eg/). The browser loads both assets from the portal's own origin.

See [Academic setup and imports](../docs/HNU-Phase3-Academics.md) for curriculum templates, academic history and grading scales.

The React and TypeScript client connects to the Express API in the adjacent backend project. The
interface opens in light mode. In the portal, the theme and desktop sidebar preference are saved
in the browser. The current term is remembered for the signed-in account within its tab.

For administrator sign-in, device recovery, the activity log and attachment history, see [the phase two guide](../docs/HNU-Phase2-Security.md).

## Running locally

Use the same Node version as the backend (tested on Node 26) and start Docker Desktop. For a new
checkout, follow [backend setup](../backend/README.md) once to generate the environment, migrate
PostgreSQL and create the fictional accounts.

From the backend directory, for a previously configured database:

```powershell
docker compose up -d --wait
npm run build
npm start
```

In another terminal, from the frontend directory:

```powershell
npm ci
npm run dev
```

Open [the portal](http://localhost:5173). Use localhost so the browser origin matches Express.
Vite proxies /api to 127.0.0.1:4000. The API uses a short-lived access token in memory and a
rotating HttpOnly refresh cookie. Web Locks serialize refresh and session changes across tabs.
Sign-out clears the query cache. No password, access token or refresh token belongs in a Vite
environment variable.

Use the local HNU_DEMO_PASSWORD value from the backend environment for the seeded accounts.
Do not commit that file. No university email or external identity service is needed for the demo.

| Account | What to try |
| --- | --- |
| 2026-01-03-00001@hnu.test | Farah's classes, lab section, course discussions, credit limit and prerequisite explanations |
| 2025-01-03-00001@hnu.test | Switch between Fall 2025 and Spring 2026 on Grades to see both Programming I attempts |
| nour@hnu.test | Choose Programming I, Fall 2026, group A. Publish to test a student's announcements page. This writes to the local database. |
| hana.ta@hnu.test | Open Programming I and use Show roster to see the assigned section |
| superadmin@hnu.test | University dashboard, create faculties and invite faculty administrators |
| admin.eng@hnu.test | Engineering dashboard, staff, admissions, programs and rosters |
| admin.cs@hnu.test | Computing dashboard, departments, accounts and course groups |

Activation and password reset use the local Mailpit inbox. The default HTTP port is 8025.
When Windows reserves that port, set MAILPIT_HTTP_PORT=18025 in the backend environment and
run Docker Compose again. The SMTP port is 3025.

## Structure and scope

- [Application shell](src/app/Portal.tsx) contains the responsive layout, routing, search and term selection.
- [Session client](src/app/session.ts) restores accounts and coordinates one retry for an expired access token.
- [Academic queries](src/shared/queries.ts) use TanStack Query, authenticated pagination and keys scoped to account, term and offering.
- [JSON contracts](../backend/src/contracts/api.ts) are shared through type-only imports.
- [Features](src/features) contain the account forms, dashboard, calendar, courses, announcements, schedule, grades and registration preview.

Students can submit eligible courses in **Registration** and follow the administrator's decision.
Seats and credits are assigned upon approval. Students can cancel requests, join enabled waitlists, and request drops or withdrawals. Faculty administrators review each action under **Requests** and check capacity and deadlines in **Readiness & scales**. See the [walkthrough](../docs/HNU-Course-Registration.md).
The calendar projects the recurring timetable over inclusive term dates in Cairo. It does not
infer holiday cancellations or attendance. Only published results appear. The client does not
calculate an unofficial GPA.

Doctors open [Materials](http://localhost:5173/materials), choose a course, group and term,
and select **Add material**. Choose a week, enter a title and attach a document or a video,
add a link, or write notes. **Edit** can change the week, title, link or notes and replace
or remove the attachment. Closed groups are read-only. Each group has its own feed and files.
With the local demo account `nour@hnu.test`, compare Programming II groups A and B for Fall 2026.
Group A includes `2025-01-03-00001@hnu.test`. Group B starts without enrollments.
See [the group view](../docs/HNU-Materials-Desktop.png) and [the mobile upload form](../docs/HNU-Materials-Mobile.png).

Students open **My courses → course → Materials** to filter by week, view PDFs, play
browser-compatible videos and download attachments. PowerPoint files open after download.
Use the refresh button to see new posts. See [limits and storage](../backend/README.md#material-storage).
Staff can also browse authorized courses and rosters. Doctors can publish announcements.
Open `/teaching` for coursework, marking, deadlines and attendance. The page adapts
to the signed-in role. See the [teaching walkthrough](../docs/HNU-Phase5-Teaching.md).
Doctors and administrators use `/results` for final grades. Students use `/grades`
for transcripts and graduation progress. The advising view is read-only.
See the [results walkthrough](../docs/HNU-Phase6-Results.md).

## Administrator workspace

Sign in at [the local portal](http://localhost:5173/login). Administrators land on a scoped
overview of students, teaching staff, account status, academic units and pending requests.
The dashboard links to filtered account lists. See the [university view](../docs/HNU-Super-Admin.png),
[faculty view](../docs/HNU-Faculty-Admin.png) and [mobile view](../docs/HNU-Admin-Mobile.png).

- **Accounts** searches names, IDs and emails, with role, status, program and faculty filters.
  Open an account to inspect it or confirm a permitted status change with a reason.
  Disabling a user revokes their sessions. Restoring an unverified account reopens activation.
- **Invite staff** creates an invited account. A staff member uses their email and employee ID
  on the activation screen to request a code. Only super administrators can add faculty administrators.
- **Admissions** admits one student or imports an XLSX workbook. Choose a program to download
  a template, fill the five columns and preview up to 200 rows before confirming the import.
  The API rechecks scope, conflicts and numbering when saving the entire batch. Existing identical
  admissions retain their numbers. Students use their email and student number for activation.
- **Faculties** allows super administrators to create and rename faculties and choose the unit label.
  Both roles can add or edit programs and credit requirements in scope. **Edit profile** in Accounts
  updates names and teaching staff affiliation. Login and academic identifiers stay unchanged.
- [**Academic setup**](http://localhost:5173/academic) manages the university calendar, faculty
  registration rules, program levels, course plans, prerequisites, groups, sections, staff, weekly
  meetings, student term assignments and administrator enrollment. See the
  [walkthrough](../docs/HNU-Academic-Management.md) and [workflow diagram](../docs/HNU-Academic-Flow.svg).
- **Courses** filters course groups by term, faculty and status. Rosters can be searched or
  filtered by section. **Requests** lets an administrator approve or reject requests, search
  recent decisions and open the manual enrollment screen.

The API enforces all access restrictions. See the [administration contract](../backend/API.md#administration).

## Verification

```powershell
npm test
npm run build
npm run test:browser
```

The browser suite needs a recent backend build, local PostgreSQL and installed Chrome, or
BROWSER_CHANNEL=msedge. It launches a temporary loopback server with the production React build,
Express and an isolated PostgreSQL schema. It exercises real authorization and publishing and
captures test verification codes in memory. It drops only its own temporary schema. Running the
portal at the same time is supported. To include SMTP delivery, run the backend API tests with
TEST_MAILPIT=1.

For deployment, serve the frontend build with a history fallback to index.html, route /api to
Express before the fallback, and configure WEB_ORIGIN and HTTPS on the backend. Keep the backend
environment and development fixtures off the public site.

## Design assets

The HNU mark is the supplied university logo. Course photographs are by
[Emile Perron](https://unsplash.com/photos/xrVDYZRGdw4) and
[Thomas T](https://unsplash.com/photos/OPpCbAAKWv8).
The approved light palette follows the [EduSphere dashboard reference](https://dribbble.com/shots/23077581-EduSphere-E-learning-platform-Dashboard).
Poppins is bundled with the application through Fontsource.
