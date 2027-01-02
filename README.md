# HNU LMS

A graduation project for the Faculty of Engineering at Helwan National University. The portal brings course registration, teaching, assessment and academic records into one application.

## What you can try

- Students request courses, view their timetable, access materials and submit assignments.
- Doctors and teaching assistants manage coursework and attendance for their assigned groups or sections. They can export attendance and marks to Excel.
- Doctors enter final marks out of 100. Faculty approval and publication determine when results appear in the transcript and GPA.
- Faculty administrators manage their own academic structure and enrollment requests. Super administrators manage university-wide settings.

## Start a local development copy

Use Node.js 26, npm and Docker with Compose and Linux containers. Start Docker first. Run the following from a fresh checkout.

**Terminal 1 — API and database**

```sh
cd backend
npm ci
npm run local:setup
npm start
```

Setup creates a private local environment, starts PostgreSQL and Mailpit, applies the Prisma migrations, seeds fictional records and builds the API. Use a fresh development database. For an existing deployment, follow the [backend guide](backend/README.md).

**Terminal 2 — React portal**

```sh
cd frontend
npm ci
npm run dev
```

Open [the portal](http://localhost:5173) and choose a [development account](frontend/README.md). Use the locally generated `HNU_DEMO_PASSWORD` in `backend/.env`. Keep this file private. The development accounts differ from those on the private review site.

## Project guide

| Directory | Contents |
| --- | --- |
| [frontend](frontend/README.md) | React, TypeScript, Vite and browser tests |
| [backend](backend/README.md) | Express, TypeScript, Prisma, PostgreSQL and the [API reference](backend/API.md) |
| [deploy](deploy/) | Docker builds, release checks, isolated environments and recovery tools |
| [docs](docs/) | [Database design](docs/HNU-Database-Design.md), [registration](docs/HNU-Course-Registration.md), [teaching](docs/HNU-Phase5-Teaching.md) and [results](docs/HNU-Phase6-Results.md) |

## Testing and private reviews

For a temporary browser link without a VPN, see [the Cloudflare test site guide](docs/HNU-Showcase.md). The public sign-in page leads to a separate copy with fictional data and individual demo passwords.

Run `node --test deploy/prehost.test.mjs deploy/live-check.test.mjs` from the repository root to check environment isolation and release safeguards. The [release workflow](.github/workflows/release.yml) describes the full test suite and Docker rehearsal.

The [Phase 10 launch guide](docs/HNU-Phase10-Launch.md) covers the isolated production rehearsal, the Linux release kit, first administrator activation, certificate renewal and recovery. A successful local rehearsal still requires a separate approved host, domain and email service before university use.

For an isolated review, see [local team setup](docs/HNU-Local-Team.md) and [private access](docs/HNU-Private-Review.md). The private review uses fictional data, local mail and offline grading. It requires a running host. GitHub stores the source code and build instructions.

Never commit runtime state, credentials, API keys, student submissions or database copies. Keep private access lists and account sheets outside the repository. Use synthetic records when testing.
