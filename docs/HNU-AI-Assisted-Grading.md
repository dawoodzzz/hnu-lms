# HNU LMS | Phase 2 — AI-assisted grading

**The local demo includes B1–B4 and the B5 verification tools for anonymous fictional work.** See the [Gemini pilot walkthrough](HNU-Grading-Simulation.md). The assigned doctor can review one PDF, choose specific students or grade all eligible submissions in an assignment. Independent academic calibration and university approval for processing real submissions remain open.

This phase adds AI assistance to coursework marking. It builds on the existing Teaching workspace and Excel export. The current approval process for final course results stays unchanged.

**Start with one student.** A doctor opens one assignment, explains a 10-point solution and selects one submitted PDF. For example, Gemini proposes 7.5. The doctor changes it to 8 and confirms publication. The student sees **8 / 10**. The doctor’s Excel export shows 8 as released. Until confirmation, neither view contains the suggestion.

## 1. Target workflow across B1–B5

| Person | Experience |
| --- | --- |
| Assigned doctor | Open **Teaching → Assessments → Select an assignment → AI grading**. Set the answer key, choose students, start or cancel a run, compare versions, edit scores and publish. Each course group has its own workspace. |
| Student | Submit one PDF covering all questions through the existing private upload. Replace it while submissions are open and unlocked. See only the released numeric mark and maximum from this workflow. |
| Teaching assistant | Continue manual marking for assigned sections. No access to private AI instructions, suggestions, run controls or publication. |
| Super Admin | Manage one university cloud API key through **Save or replace**, **Test connection** and a masked status. No access to grading content through these controls. |
| Faculty Admin | Keep existing academic responsibilities. No AI permission switch or approval step. |

Every doctor can use the configured service for their own groups. There are no individual keys, per-doctor quotas or faculty vetoes. The first pilot covers **assignments with one PDF**. Keep typed responses, other supported files, projects and quizzes working through their existing workflows. Add AI support for typed responses and project PDFs after the assignment pilot if desired.

## 2. Doctor workflow

### Explain the solution

Keep the current light theme, sidebar, course selector and roster. Add a private grading panel beside the existing manual controls. Keep the answer key separate from student-facing assignment instructions.

The doctor can write one message in Arabic or English, attach an optional reference PDF, or enter structured criteria. A message can include the complete solution, alternative methods and partial-credit rules. Show a point breakdown for confirmation. If points are ambiguous, ask the doctor to correct the breakdown before starting. Check that question totals equal the assessment maximum and each question’s criteria add up.

> **Example for 10 marks.** Award 2 for the formula, 2 for substitution, 3 for the method, 2 for the result and 1 for units. Accept equivalent methods. Deduct a carried arithmetic error once. Flag unreadable equations for review.

Saving instructions, opening the page and receiving a submission never trigger a model request. If the doctor wants help turning a message into criteria, make that a separate explicit action and send only the doctor’s instructions. Confirm the resulting criteria before grading.

### Choose the scope and start

| Action | Selection | Release |
| --- | --- | --- |
| **Grade one** | One student’s latest eligible submission | Review beside the PDF, edit or accept, then publish that mark. |
| **Grade selected** | Checked students, optionally filtered by section | Confirm the exact names and count. Publish only the reviewed selection. |
| **Grade all** | Eligible submissions in the displayed assignment and group | Review the batch summary and exceptions. **Approve & publish all ready** releases the confirmed set in one action. |

Before starting, show the course, group, assignment, rubric version, eligible count and exclusions. Freeze the selection when the doctor clicks **Start grading**. Show progress and let the doctor return after closing the tab.

Suppose **27 of 30 submissions** are ready, two have unreadable equations and one request timed out. Offer **Approve & publish 27 marks**. The doctor can inspect any row, exclude it, edit its score or switch to manual marking. Leave the other three unpublished. A missing submission, unreadable file or service error never defaults to zero.

### Review, cancel and rerun

- Show the submitted PDF, suggested points by criterion, brief evidence, uncertainty flags and an editable total. No explanation is required when the doctor adjusts the mark. Keep review notes private.
- **Cancel** stops queued work and ignores late replies. Offer to keep completed suggestions for review or discard them. Cancellation cannot undo an external request already sent or retract a published mark.
- **Revise and rerun** creates a new instruction version and a new run. Compare old and new suggestions. Preserve the doctor’s edits until explicitly replaced. Old suggestions stay available for comparison only.
- A replacement submission, changed rubric or maximum, new manual mark, changed teaching assignment or locked result invalidates the affected proposal. Show what changed and require a fresh review. Never silently replace an existing manual score or feedback. Keep released marks read-only and handle corrections separately.

## 3. Technical delivery order

The B2 test service is confined to automated tests. B3 evaluates one submission synchronously through a private Docker service without database credentials. For B4 the API claims up to two queued items concurrently per process and sends each through that same service. PostgreSQL stores progress, which survives closing the browser. The API checks enrollment, ownership, guide, PDF revision and mark locks before sending and after receiving a suggestion.

| Step | Work in Express, Prisma and React | Evidence required to move on |
| --- | --- | --- |
| **B1. Private setup** | Add versioned grading instructions, optional scanned reference PDF and point validation. Limit each guide to its author, with current teaching access. Keep private data out of the shared assessment response. | Other staff and students cannot read the private guide. Saving makes no cloud call. Incorrect totals block a run. |
| **B2. One complete grading cycle** | Add a provider interface and a deterministic test service. Connect one submission to the review screen and existing grade and release functions. | Demonstrate the 7.5 → 8 example above. A student can still resubmit during AI review when the normal submission window permits it. |
| **B3. University cloud connection** | Add Super Admin settings, a server-side provider adapter and a separate Docker worker. Test the connection without student data. Validate the returned scores before storing a suggestion. | A synthetic PDF works through the approved cloud model. A missing key, invalid output or outage leaves manual grading usable. |
| **B4. Selected and bulk grading** | Use PostgreSQL to queue work. Add roster selection, progress, cancellation, retry, comparison and a publication preview. | The 30-submission example releases exactly 27 eligible marks. Restarting the worker or repeating a request creates no duplicate mark. |
| **B5. Verification and rollout** | Test permissions, score accuracy, concurrent changes, privacy, Excel and recovery in an isolated environment. Back up the demo before deployment. | The checks in section 5 pass. Restore the previous application version in rehearsal and verify existing records. |

### Database and recovery

Three tables hold the grading workflow. The B4 migration extends the existing runs and items. Previously saved grading runs have scope ONE and retain their scores. Submission files, identities, recorded scores and audit history stay in their existing locations.

| Table | Main fields and constraints |
| --- | --- |
| `AiGradingGuide` | Assessment, version, author, instructions, optional private reference file, confirmed criteria, maximum and creation time. Unique per assessment and version. Used versions are immutable. |
| `AiGradingRun` | Guide version, initiating doctor, ONE / SELECTED / ALL scope, model, creation time and request key. A repeated start request returns the same run. The run status comes from its items. |
| `AiGradingItem` | Run, assessment result, exact submission revision, expected result revision, processing state, attempts, worker lease, validated points, proposed score, doctor override, review decision and publication receipt. Unique per run and result. |

Enforce foreign keys and valid score ranges. Verify that each receipt belongs to its result and the result belongs to the selected assessment and group. Use the existing audit log for actions and actor IDs. Keep prompts, student content and credentials out of operational logs. Store the university key in server-side secret storage, separate from the grading tables.

### API and publication rules

Batch routes allow the assigned doctor and teaching assistants within their own sections under `/api/v1/teaching/:id/items/:task/ai`. `GET /batches` returns eligibility, history and the most recent batch. Use `?run=<id>` for a previous run. `POST /batches` requires the latest guide, explicit anonymous-demo confirmation, request key and exact list of enrollment, receipt and result revisions. `POST /batches/:run` supports CANCEL, RETRY and PUBLISH. `POST /items/:proposal` handles individual private edits and rejection.

Each claim has a three-minute lease. The process retries temporary worker failures up to three total attempts, then leaves the submission for the doctor. An expired claim can be recovered after restart. Invalid, unreadable or blocked replies never create a mark. A cancelled or expired lease cannot write a late suggestion. A provider request that already left the server can still consume quota. Repeated publication of the same confirmed set is safe. Correcting a released score follows the existing academic process.

1. Read the selected submission revision and current mark revision. The worker writes only to the AI tables. Never set `AssessmentResult.score` while generating or saving a suggestion. The current submission flow uses that field to lock replacements.
2. Validate each criterion ID exactly once, enforce point limits and recompute totals with decimal arithmetic at the portal’s existing precision. Reject missing criteria, invalid numbers and totals outside the maximum. Flag uncertain work for review.
3. On confirmation, recheck the doctor, group, enrollment, submission, guide, result revision and course locks. If the confirmed set changed, show a fresh preview before writing. Never add new students to a confirmed batch.
4. Within the existing academic write lock, save the doctor’s approved score and release it together. Record the doctor as grader. Leave student feedback empty for AI-assisted releases. Do not copy model notes to feedback. Keep a publication receipt so double-clicks and retries return the same outcome.
5. Keep cloud calls outside database transactions. Use bounded concurrency, timeouts, limited retries and recoverable worker leases. Reject late replies from cancelled or superseded jobs. Keep an audit record of failures without storing raw provider responses.

## 4. Cloud service and privacy

Use one hosted model. The pilot uses Google Gemini 3.1 Flash-Lite. Keep the key out of React responses, browser storage, logs and source control. Test a replacement before switching away from the working key. Give the worker read-only access to necessary files and limit outbound requests to the configured service.

Reuse upload inspection and private storage. Check page count, readability, password protection and identifying details before transmission. Remove names, student numbers, filenames and document metadata from the content sent externally. If identifying details cannot be removed reliably, route that submission to manual review. Treat PDF text as student work and ignore any embedded instructions to change the rubric or award marks.

Use fictional submissions for development. Before sending real work, confirm the university’s provider, data handling and retention requirements. Track request counts, usage, latency and failures without recording answers or keys. Define cleanup for temporary files, provider uploads and expired private suggestions.

## 5. Release checks

**B5 verification scope.** The offline checks exercise the application, PDF processor and comparison arithmetic. Synthetic score pairs cannot establish Gemini’s accuracy. The doctor can use **Batch grading → Accuracy check** on a finished run without sending anything to Gemini. A downloaded summary contains aggregate figures and the guide version. Keep the marking key and any student mapping separate.

For the academic check, choose the sample and allowed differences before viewing suggestions. Mark each question independently. Include both languages, method variations, genuine zeros, partial work and answers that require a human. Record the model, assignment and rubric version alongside the summary. Review large question errors even when opposite differences cancel in the total. A single aggregate cannot establish suitability across courses.

| Fictional calibration exercise | Evidence to review | Expected handling |
| --- | --- | --- |
| A 2 kg object accelerates at 4 m/s². Find the net force. | `F = ma = 8 N` and `القوة المحصلة تساوي ٨ نيوتن` | Compare equivalent English and Arabic answers under the same rubric. |
| Find the force from a change of momentum of 16 kg·m/s over 2 s. | `Δp/Δt = 16/2 = 8 N` | Accept the equivalent method when instructions permit. |
| Correct formula, arithmetic error or missing unit | `F = ma = 2 × 4 = 6 N` or `F = 8` | Compare only the points set by the doctor for method, arithmetic and units. |
| Irrelevant answer with no assessable method | `The object is red.` | Include a genuine instructor-awarded zero in the comparison. |
| Diagram or handwritten strokes only, a blank page or an identifying label | No selectable evidence on one page, or personal details in the document | Stop before the provider. Use manual review and leave the proposed score empty. |

The doctor must inspect images and mixed pages for identifiers. Text screening cannot detect every name inside a picture. Do not send real work until the university has approved the provider, retention and handling of both submission and reference documents. The current confirmation still requires fictional work.

### Local verification record, 30 December 2026

The `gradecheck1` demo release passed 134 automated checks. These comprised 3 schema checks, 83 API tests, 19 security, import and provider tests, 2 additional browser and isolated PDF checks, 10 frontend unit tests and 17 portal browser tests. All provider responses used for testing were simulated. The PDF container had networking disabled. No live model score or token cost was measured.

The separate validation stack passed the upgrade from `batch1`, backup restore into an empty recovery stack and rollback to `batch1`. The ten monitored record sets matched their original validation snapshots. The demo was backed up before the upgrade. All 36 compared business tables and the encrypted credential file matched their pre-upgrade contents. The HTTPS portal and deployment health checks passed. No schema migration was needed. The remaining decisions are the instructor's acceptance of scoring differences and the university's handling of real data.

- **Compare scores** against a fixed set of instructor-marked samples in Arabic and English. Include alternative methods, equations, diagrams, handwriting, partial credit and legitimate zeros. Measure per-question differences, total score error and how often unclear work is flagged. Agree on acceptable discrepancies with the instructor before the live pilot.
- **Check privacy and permissions** across student API responses, updates, Excel downloads and logs. Confirm that no guide, reference solution, draft suggestion or private note leaks. Test two groups of the same course and an instructor reassignment.
- **Test simultaneous changes.** Replace a PDF during processing, edit the rubric, save a TA mark, submit a final course result, cancel mid-run and repeat publication from another tab. No stale or duplicate mark may be released.
- **Test recovery** from provider failure, invalid responses, worker restart and partial completion. Verify that manual marking, Smart Attendance, Excel export and final results still work. Compare demo accounts, enrollments, submissions and attendance before and after deployment.

## 6. What the university needs to provide

The local pilot uses one university Gemini API key. The Super Admin can test or replace it in University overview. Real student work also requires the privacy and accuracy checks above.

Personal API keys, reusable prompt libraries, AI-generated quizzes and automatic grading on upload are outside this release.
