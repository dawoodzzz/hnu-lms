# HNU LMS · Gemini grading pilot

Use fictional assignments and answers only. The university connection uses **Gemini 3.1 Flash-Lite**. Saving a guide or submitting work never calls Google. Each click on **Grade with Gemini** sends a single answer, the private instructions and any reference PDF for evaluation. Each connection test sends a small fictional arithmetic question. These requests use the API project's quota.

## Check or replace the university key

Sign in as **Super Admin** and visit [University overview](https://localhost:8443/home). Under **AI grading**, choose **Test connection**. To rotate a credential, choose **Replace key**, paste a new key directly into the password field, then choose **Test & save**. A failed test keeps the old key. Verify the replacement before revoking the previous credential in [Google AI Studio](https://aistudio.google.com/api-keys). Never share a credential in a chat, screenshot, ticket or commit.

## Try one assignment

1. Use separate browser profiles for an assigned doctor and a student. In the local demo, `team.hadeer.ahmed@hnu.test` teaches **LAB303 · Group A · Fall 2026** and `team.youssef.tawfiek@hnu.test` is enrolled there. Open [Teaching](https://localhost:8443/teaching). Use an isolated practice group if you want to leave all existing records unchanged.
2. Pick a published 10-point assignment. To create one, choose **Online submission**, set the maximum to 10 and set a past opening time and future deadlines. TAs must select an assigned section. Choose **Save activity**, then **Publish assignment**. The first submission locks that activity. Other activities remain independent.
3. In **AI grading**, enter this example guide in the private editor. “For A, award 6 points if the sum of 17 and 6 is 23, otherwise 0. For B, award 4 points if the capital of France is Paris, otherwise 0. No partial credit.” Create two criteria worth 6 and 4. Confirm the point distribution and save.
4. As the student, submit [the fictional sample PDF](data/HNU-Gemini-Example.pdf) in **Coursework**. As the doctor, refresh the roster, choose the student and inspect the PDF. Confirm that the guide and files contain only anonymous fictional information. Click **Grade with Gemini** once.
5. The sample should earn **6 / 10**. The addition is correct, but the answer to B says Rome. Compare the proposed points with the work. Accept or edit the mark, save it privately, or reject the suggestion. A private edit does not lock resubmission.
6. **Review & publish** shows the selected student and score. **Confirm & publish** releases the number to the student and the Excel gradebook. The guide, suggestion and private breakdown remain restricted to the doctor. This changes a real record in the selected environment.

## Limits and recovery

- The pilot accepts one answer PDF and an optional reference PDF. Each must be unencrypted, contain selectable text on each page and have at most 12 pages. The combined limit for grading is 12 MiB and the guide supports at most 100 criteria for cloud scoring. Use manual grading for scanned images, typed answers, unsupported files or unclear submissions.
- The worker screens text for email addresses, long numbers and known student identifiers. Reprinting the pages removes original document metadata. Automated checks can miss details in images or unusual formatting. The doctor must inspect all content. Real student data requires separate privacy approval and grading accuracy checks.
- Changing the guide or submission invalidates a pending suggestion. Existing marks, feedback and academic locks take priority. If the provider times out, rejects a key or returns invalid points, no grade is saved. Refresh before retrying. Manual marking remains available.

## Grade selected students or a full group

1. Open **Teaching → Assessments**, select a published assignment, then choose **Batch grading**. The local example **LAB401 · Group A** has multiple enrolled students. A new assignment stays private until the assigned doctor selects **Publish assignment**.
2. Save the private guide. Have students submit anonymous fictional PDFs. The roster shows which files are eligible and why other rows are excluded. The section and name filters apply to **Select visible**. **Grade all** includes every eligible section in this group.
3. Choose **Grade selected** or **Grade all**. Check the guide version, group, names, submission versions and exclusions. Confirm the anonymous content and select **Start grading**. Each file can consume Gemini quota. Closing the tab leaves processing active.
4. Reopen **Batch grading** to see progress or choose a previous batch from **Grading history**. **Cancel batch** stops pending work and ignores late replies. Choose whether to discard completed private suggestions. Released marks are preserved. **Retry failed** rechecks the selected receipts and guide.
5. Open **Review PDF & points** for one student. Accept, reject or change the mark. Use **Save edit** to keep a private change. After editing the guide, choose **Regrade with latest guide**, review the new selection and start a fresh run. Previous scores are shown alongside current scores. The last saved private edit carries over for the same PDF if it fits the current maximum.
6. Uncheck anyone you want to hold back. **Review & publish** shows the exact names and scores. Only **Approve & publish** releases that set. If anything changed, refresh and review again. The student and Excel receive only the approved numeric mark.

The automated batch test uses a disposable PostgreSQL schema and an offline test grader. Run `node --test --test-name-pattern="Batch grading lifecycle" tests/api.test.mjs` in the backend and `node --test tests/batch-grading.browser.mjs` in the frontend after building both. It exercises 30 submissions with three simulated failures, cancellation, recovery, stale work, Excel, and publication on mobile. It does not send student files to Google.

An optional cloud check runs from the frontend with `HNU_BATCH_SMOKE=1` and `node --test tests/batch-cloud.smoke.mjs`. It uses a generated mechanics exercise for two fictional students in a disposable schema. The test sends at most two grading requests through the local demo worker, checks both scores and leaves both unpublished. These requests use the university project's Gemini quota. Clear the environment flag afterwards.

## Compare a finished batch without spending tokens

1. Mark a fixed fictional sample independently, before looking at the AI scores. Choose an acceptable difference in points with the instructor.
2. In **Teaching → Assessments → Batch grading**, select an existing finished batch. Expand **Accuracy check**. A new batch, a retry and a connection test all use quota. Opening this panel and reviewing a previous batch do not.
3. Enter the reference marks for all questions on each sampled answer. A blank means unmarked. Zero is valid. The panel compares the original suggestion with the independent mark, even after the doctor has edited or published the official score.
4. Check the signed difference for each question, the mean absolute error per question, the mean and largest absolute total errors and the number strictly above your chosen tolerance. Only complete comparisons enter these statistics. A positive difference means the suggestion was higher. Differences are shown in points, rounded to three decimal places.
5. The unclear rate uses scored plus explicitly unclear replies as the denominator. Unreadable PDFs, blocked content, quota errors and other failures are separate. Cancelled, stale, discarded and superseded rows are excluded. Retrying a row updates its status, so save the summary before retrying if you need the original breakdown.
6. **Download summary** saves aggregate figures in JSON without roster details, free text, filenames or individual marks. The typed reference marks stay in memory and clear when you switch batches, reload or leave the review. No grade changes or publication occur here. Treat summaries of small samples as confidential.

## Offline verification and recovery

From the project root, the following checks use disposable data and simulated provider responses. The PDF test uses the local grading image, Chrome and Docker with networking disabled. The browser suite explicitly leaves the cloud smoke tests off.

```powershell
$env:HNU_GEMINI_SMOKE = '0'
$env:HNU_BATCH_SMOKE = '0'
$env:HNU_OFFLINE_GRADER_IMAGE = 'hnu-grader:gradecheck1'
npm --prefix backend test
node --test backend/tests/grading-pdf.mjs
npm --prefix frontend run build
npm --prefix frontend test
npm --prefix frontend run test:browser
```

Use `node deploy/init.mjs validation` once for a new disposable stack. Bring up the prior built tag first and then the candidate with `node deploy/release.mjs validation up <tag>`. This profile uses a separate database, secrets, backup store, volumes and the loopback port 8448. Recovery uses a different project and empty recovery volumes. Compare the protected records before and after restore and rollback. Never reuse a demo key in an old image which predates the offline flag.

The validation and restore profiles force `GRADING_OFFLINE=true` on this release. The API does not claim queued work and refuses starts, retries and key tests. The worker independently blocks requests. Existing scores and manual marking remain available. Operators may set the same flag in the environment's private release settings and redeploy the current version to pause cloud work. Check outstanding jobs before resuming because queued jobs can restart.

After a quota response, remaining queued items in the same batch stop for explicit retry. In-flight requests may still finish. The worker pauses further tests and grading against the current key for one minute. Failed items never release a zero. Review quota availability before retrying. Logs report the outcome, elapsed time and provider token count when available. Temporary PDF copies are removed after processing. Private guides and review history remain in the protected database and storage under the existing backup policy. Agree retention and deletion rules before processing real coursework.

## Deployment and verification

The API communicates with a private Docker worker over an authenticated, encrypted channel. The worker has no database access, public port or upload volume. Its writable directory contains an encrypted university credential. The separate wrapping secret is mounted as a Docker secret. Restrict the deployment state directory to authorized operators. Preserve both files separately when transferring the installation, or provision a new key. On Linux the worker runs as UID 1000 and requires write access to its own credential directory. Use the Docker demo for the pilot. Standalone development uses a separate credential store and needs Poppler utilities on PATH.

The normal automated suites inject an offline test service. The opt-in browser test uses a disposable database and a generated mechanics worksheet with a reference PDF. It needs the running local demo and calls Google through its worker. In PowerShell from the repository root, set `$env:HNU_GEMINI_SMOKE='1'` and run `node --test frontend/tests/ai-grading.browser.mjs`. Remove the variable after the run. The expected proposed score is 10. The test edits it to 8 and verifies that only the approved 8 is released.
