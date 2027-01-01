# HNU LMS | Smart Attendance and AI-Assisted Grading Plan

**Start with attendance.** Deliver a working register for one dated lecture or section, then add rotating QR codes and a campus location check. Release attendance independently. Begin AI grading after the attendance pilot passes. Neither feature requires changes to the official course result approval process.

**First task for the team** — Open an existing class register, select **Manual** or **No Attendance** for one date, refresh the page and verify that the next class keeps its own setting. Finish this test before building the scanner.

# Phase 1 — Smart attendance

## A1. Choose a mode for each class

Keep the current Teaching and Coursework screens. The doctor controls each meeting in their course offering. A teaching assistant can run attendance only for an assigned section. Students can check in and view their own record. Administrators retain their existing reporting scope.

| Mode | What the class sees | Effect on the register |
| --- | --- | --- |
| No Attendance | Attendance is not required today. | Exclude the date from attendance counts. No absences are created. |
| Manual | Staff take the register. | Keep Present, Late, Absent and Excused. An unmarked row stays unmarked. |
| Smart | Students scan the rotating QR and verify their campus location. | Valid check-ins appear on the same roster. Staff resolve exceptions before closing. |

**Database and API.** Add one session per meeting and Cairo calendar date. Store the mode, state, opening and closing times, optional late cutoff, staff member and revision. Keep the current unique attendance record per meeting, date and enrollment. Treat existing dated registers as manual and leave their marks intact.

**React.** Add the mode selector, date, section, roster and save confirmation to the current register. Default to Manual for existing classes. Switching from Smart to Manual stops scans and preserves marks. Switching a populated register to No Attendance requires confirmation and an audit entry. Retain the history while excluding that date from reports.

**Acceptance test.** Skip Tuesday’s lecture, mark Wednesday’s section manually and reload both. Tuesday adds no attendance or absence. Wednesday’s marks persist. A teaching assistant assigned to another section cannot edit either register.

## A2. Add the rotating QR and campus check

1. **Open the session.** The server checks the timetable, teaching assignment, term and Cairo date. Staff display a full-screen QR with a countdown. Proposed pilot settings are a 10-minute window, a fresh QR every 15 seconds and an optional late cutoff after 5 minutes.

2. **Scan on a phone.** The student signs in, opens Scan Attendance and grants camera and location access. Request one fresh location reading. Let the student prepare permissions before scanning so the QR does not expire during the prompts.

3. **Verify on the server.** Check the short-lived QR against the open session, server time, enrollment, offering and section. Compare the reading and its reported accuracy with the approved boundary of the entire university campus. Repeated requests return the original receipt and cannot overwrite a staff correction.

4. **Show the outcome.** Confirm Present or Late. Refuse automatic check-in for a clearly off-campus reading. Offer a retry or staff review for denied permissions, weak accuracy, boundary uncertainty or connectivity problems. Staff can mark the student manually. A failed scan never creates an automatic absence.

**Location limits.** The campus check cannot prove which room a student is in. A live QR can be forwarded. Use QR and campus location only. Exclude device fingerprinting, one-account-per-phone rules, Wi-Fi checks, biometrics and continuous tracking. Store the decision, time and reason for review. Discard raw coordinates and keep them out of logs.

## A3. Close the register and verify the pilot

**Staff workflow.** Show live counts, a review list and an End Attendance action. Expiry or closure stops new scans. Let staff resolve exceptions, confirm remaining absences and correct entries with the existing audit trail. Show students only their own recorded status. A second staff tab must refresh before replacing a newer edit.

**Pilot inputs.** Confirm the campus boundary with HNU before enabling real check-ins. The current demo is accessible only on the host computer. Use simulated locations in browser tests, then a separate HTTPS test environment reachable from phones with isolated test accounts. Keep the local demo private. [Browser location permissions](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition) and [reported accuracy](https://developer.mozilla.org/en-US/docs/Web/API/GeolocationCoordinates/accuracy) inform these tests.

**Release criteria.** Test Android and iPhone, a valid scan, a QR shared by two different enrolled students, simultaneous retries by one student, expired codes, wrong sections, withdrawn students, off-campus and uncertain readings, network loss, late arrival and a switch to Manual. Verify that every accepted student has exactly one mark, skipped dates never affect totals and pre-existing records survive the migration.

**Fallback.** If the smart check fails during class, switch the session to Manual and finish the same roster. Keep Manual and No Attendance usable if the smart option is withdrawn from a release.

# Phase 2 — AI-assisted grading

See the [detailed implementation plan](HNU-AI-Assisted-Grading.md) for the build order, database changes, approval workflow and release checks.

## B1. Let the doctor explain the answer

Extend the existing assignment editor. Each student uploads **one PDF covering all questions** through the current scanned, private submission flow. Keep each replacement as a new submission version. Ordinary submissions and manual grading continue to work without an AI service.

Give the doctor a private editor for the question, maximum score, optional reference PDF and an explanation in Arabic or English. Allow one message containing the full worked solution, point distribution, alternative methods and partial-credit rules. Offer structured criteria for doctors who prefer them. Validate the points against the assessment maximum before a run.

**Example instruction for a 10-point question**

> Award 2 points for selecting the formula, 2 for substitution, 3 for the method, 2 for the numerical result and 1 for units. Accept an equivalent method. Deduct a carried arithmetic error only once. Flag any unreadable equation for my review.

Saving the instructions or receiving a submission starts no AI work. Only the assigned doctor can start a run, review suggestions or authorize release through this workflow.

## B2 and B4. Review one suggestion, then extend to groups

| Doctor’s choice | Scope and review | Publication |
| --- | --- | --- |
| Grade All | Process the latest eligible PDF from each student in the selected assignment and course group. Show progress, exceptions and editable scores. | After review, one **Approve & Publish All Ready** confirmation releases eligible marks together. Show the count and exclusions first. |
| Grade One or Selected | Choose a student or any subset of the roster. Inspect the original PDF next to the suggestion. Accept, edit, reject or mark manually. | Publish only the confirmed selection. Other students’ marks stay unchanged. |

**What the student sees.** Only the final numeric mark appears after publication. Keep the prompt, answer key, AI suggestion, deductions and review notes private. The doctor can change a mark without writing an explanation. Formal submission, approval and publication of the final course result remain separate.

**Example batch.** With 30 submissions, 27 ready results, two unclear scans and one service failure, show “Publish 27 marks”. Leave the other three unpublished for manual review or retry. A missing, failed or unreadable answer never becomes a zero by default.

## B4. Cancel, revise and regrade safely

- **Cancel** stops queued work and ignores late responses from that run. The doctor can discard unpublished suggestions or keep completed ones for review. Cancelling never retracts a published mark.

- **Edit and rerun** saves a new version of the instructions. The doctor chooses one, selected or all submissions again. Show changes beside the prior suggestions and preserve manual edits until the doctor explicitly replaces them.

- **Check for changes** before accepting or releasing marks. A replacement PDF, revised prompt, changed grade or locked course result blocks publication of an outdated suggestion. Require a fresh review of affected rows.

- **Protect published grades.** A rerun cannot silently overwrite them. Show any proposed correction separately and respect the existing result locks. A retry of the same publish action must not release a mark twice.

## B3. Connect one university API key

**Super Admin.** Provide one masked university key setting with Save or Replace, Test Connection and a simple status. Every doctor can use the service for their own courses. No per-doctor enable switch, approval list, usage quota or faculty veto. No individual keys in this release.

**Express and PostgreSQL.** Keep the cloud provider key in server-side secret storage. B3 uses the private Gemini worker for a single submission. B4 adds durable batch jobs. Track the doctor, assessment, scope, prompt version, model, submission version, run status, proposed score and review decision. Keep suggestions separate from recorded grades so processing cannot lock resubmission or publish a mark.

**Validation and privacy.** Send only relevant, de-identified content to an approved cloud provider. Screen PDFs for identifying details and route uncertain cases to manual review. Treat student instructions inside a PDF as untrusted content. Validate question scores and recompute totals on the server. Preserve manual marking during timeouts, service limits or outages.

## B5. Verify grading before release

The demo now includes a private [accuracy check](HNU-Grading-Simulation.md#compare-a-finished-batch-without-spending-tokens), anonymized summary download, offline PDF checks, recovery rehearsal and shared-key quota handling. [Calibration and release checks](HNU-AI-Assisted-Grading.md#5-release-checks) separate automated tests from academic sign-off. Real student work remains outside the pilot.

Compare proposed scores with instructor-marked samples covering alternative methods, arithmetic errors, handwritten equations, diagrams, Arabic and English. Record discrepancies per question, flag unreadable pages and have the instructor review the differences before enabling real student work.

Test all, selected and single-student runs, cancellation while processing, prompt edits, replaced PDFs, partial failure, duplicate publication requests and locked results. Inspect student API responses as well as the UI. Confirm that only the approved score is visible and that one doctor cannot read or grade another doctor’s submissions.

**Rollout.** Back up the demo before each migration and test on an isolated copy. Preserve accounts, enrollments, attendance and published results. If the cloud service fails, pause its worker and continue with manual grading. Keep the attendance release independent.

# Deferred work

Save reusable prompts, generate quizzes or assignments from lectures, and support personal API keys in a future release. The current scope requires no prompt library, question generator or local AI model.
