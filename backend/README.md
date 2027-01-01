# HNU LMS backend

For registration, waitlists, drop and withdrawal reviews, deadlines and delivery retries, see [phase four](../docs/HNU-Course-Registration.md).

For reviewed curriculum versions, prior attempts and academic readiness, see [phase three](../docs/HNU-Phase3-Academics.md).

For the isolated HTTPS pilot, image builds, rollback and tested recovery procedure, see the [phase one operating guide](../docs/HNU-Phase1-Operations.md).

Express 5 and TypeScript serve a versioned API for Helwan National University.
PostgreSQL has [34 tables](../docs/HNU-Database-Design.md), including one for
revocable sessions. The Prisma CLI and client are pinned to 7.10.1.
See the [API guide](API.md) for request examples and the permission matrix.

## Material storage

The assigned doctor publishes weekly materials in a specific offering. One post accepts
one PDF, PPT or PPTX up to 50 MiB, or MP4, MOV or WebM up to 512 MiB, plus optional notes
and an HTTP(S) link. Multiple posts can share a week. Deployed environments retain previous attachments for 30 days. The assigned doctor can restore them in the editor. See the [API](API.md#weekly-materials).

The API streams uploads to a private folder at `MATERIALS_DIR` (default `storage/materials`
relative to the backend working directory). Keep it outside public web roots. Use persistent
storage and back it up with PostgreSQL. Set any reverse proxy request size and timeout limits
to allow large multipart uploads. The API checks file extensions and format signatures.
Staging and production also require ClamAV, a separate encryption key for administrator MFA and private storage. See the [security and deployment guide](../docs/HNU-Phase2-Security.md). Development without CLAMD_HOST and MFA_KEY is limited to trusted local fixtures.

## Run locally

Use Docker Desktop in Linux container mode and Node.js with native TypeScript
support (tested on Node 26). Run these commands from the backend directory.

```sh
npm ci
npm run local:setup
npm start
```

Setup creates local secrets, starts Docker services, generates Prisma Client,
applies migrations, seeds the database, verifies it and builds TypeScript.
It preserves existing passwords and adds an authentication secret to an older
generated environment. Never commit or share the local environment file.

Open [health](http://127.0.0.1:4000/health) and run `npm run demo` in another
terminal. It signs in as each role, checks an allowed and a forbidden route,
then signs out. This creates normal session history and audit events. Use
`npm run dev` for automatic reload during development, with only one server
listening on port 4000. View local activation and reset messages in
[Mailpit](http://127.0.0.1:8025). If port 8025 is reserved, set `MAILPIT_HTTP_PORT=18025`
in the local environment and open [the alternate inbox](http://127.0.0.1:18025)
after running Compose again. See the [React client guide](../frontend/README.md) for
portal login, role examples and browser tests. Run `npm run db:studio` for the optional
[Prisma Studio](http://127.0.0.1:5555). Keep both on this computer.

When Windows reserves port 3025, set `SMTP_PORT=13025` in the local environment.
Run `docker compose up -d --wait mailpit` and restart the API to use the same port.

## Project layout

- `src/server.ts` starts the listener, checks the database and handles shutdown.
- `src/app.ts` builds the Express application. Database and mail dependencies
  can be supplied by tests. HTTP policies and error handling are shared.
- `src/modules/auth` handles credentials, sessions, email codes and access rules.
- `src/modules/admin` handles faculties, programs, accounts and student admission.
- `src/modules/admin/academic` handles the [academic setup workflow](../docs/HNU-Academic-Management.md)
  with scoped, audited transactions. Administrator enrollment uses the same rules as student preview.
- `src/modules/academics` applies course, section and advisor assignments to requests.
  The weekly schedule uses the section assigned to each confirmed enrollment.
- [Public API types](src/contracts/api.ts) describe the JSON returned to React.
  See [screen examples](API.md#requests-and-responses-for-react) for sample requests.
- `src/modules/registration` evaluates student eligibility, accepts requests and handles
  administrator decisions. Run `npm run demo` for the seeded student's current registration window,
  credit balance and course-by-course results.
- `prisma` holds the schema, migration history, sample data and verification checks.

## Database

PostgreSQL listens on 127.0.0.1:5432. Connect to `hnu_dev` as `hnu` with
`HNU_DB_PASSWORD` from the local `.env`. The database owner is not a superuser.
The separate bootstrap password is for PostgreSQL administration. Do not share
or commit either password. Docker initializes the roles only on a fresh volume.
Keep the same credentials when restarting the existing volume.

## Explore the fictional dataset

The initial seed covers 24 application tables, 2 faculties, 3 programs,
12 students and all five account roles. Accounts use the reserved hnu.test domain.
The sample catalog, limits and dates are illustrative. Sessions start empty.

- Follow student `2025-01-03-00001` through student_terms and enrollments.
  Programming I (CSE101) has an F at 52% followed by a B+ at 86%.
- Compare CSE101 offerings A and B in Fall 2026. A has four seats, two lab
  sections and one waiting student. Inspect the quiz, answers and attendance.
- Filter enrollments by pending_review, withdrawn, dropped or rejected.
  Grade bands contain the supplied 12 numeric and five special outcomes per faculty.

## Commands for an existing checkout

| Command | Purpose |
| --- | --- |
| `docker compose up -d --wait` / `npm run db:stop` | Start or stop PostgreSQL and Mailpit while keeping the database volume. |
| `npm run build` | Generate the Prisma client and compile TypeScript. |
| `npm test` | Run schema checks, compile and test the API against a temporary schema in the local Docker database. |
| `npm run test:api` | Run the compiled API tests. Set `TEST_MAILPIT=1` to include local SMTP delivery. |
| `npm run test:browser` | With local PostgreSQL running and the backend built, use installed Chrome with temporary ports and an isolated schema to verify cookies, reload, term selection, weekly schedule, posts and sign-out. Set `BROWSER_CHANNEL=msedge` for installed Edge. |
| `npm run db:status` | Check migration history. |
| `npm run db:deploy` | Apply pending migrations. |
| `npm run db:seed` | Insert missing demo IDs in one transaction. Existing rows are preserved. A conflicting natural key aborts the seed. |
| `npm run db:verify` | Check constraints, sample outcomes and row counts on the local demo. Changes to the examples may cause assertions to fail. |
| `npm run db:check` | Validate Prisma and test the migration SQL in disposable PGlite without touching Docker data. |
| `npm run db:generate` | Refresh the TypeScript client in `src/generated/prisma`. |

The [initial migration](prisma/migrations/20261224203500_init/migration.sql)
includes 42 row checks, 50 foreign keys and two partial unique indexes.
The [session migration](prisma/migrations/20261224210000_auth_sessions/migration.sql)
adds a lifetime check and the foreign key to users.
The [enrollment migration](prisma/migrations/20261225114500_enrollment_guards/migration.sql)
checks term identity and published prerequisites when assigning a seat. It
also protects referenced academic records from reassignment. Existing grades and
completed attempts are retained when a curriculum changes.
Do not execute [checks.sql](prisma/checks.sql) again. Use new migrations for
future changes. The seed uses a local-only connection guard and the demo password
in `.env` to create individually salted scrypt hashes for new accounts.

## Course registration

See the [API](API.md#course-registration) and [user guide](../docs/HNU-Course-Registration.md).
With PostgreSQL running and both projects built, `npm run demo:registration` serves a separate
local portal on 127.0.0.1:5190. It uses a disposable schema, synthetic accounts and an open
registration period. Mail stays in memory. Use Ctrl+C to clean up the demo. The main
calendar and registrations are unchanged.

## Future academic workflows

Future waitlist promotion must coordinate seat reservations with
administrator enrollment and recheck eligibility within the write transaction.
Check assessment ownership when grading.
Enforce grade weights and mark limits across rows before publication, record
audited changes, and use the highest eligible course attempt when calculating
CGPA. These cross-record policies are outside the current schema tests.
