# HNU LMS | Local team test

Release `teamready2` · 30 December 2026 · Hosting deferred

Open [the team sign-in page](https://localhost:8449/login) **on the computer running Docker Desktop**. No VPN, tunnel, paid account, domain or router change is needed. Other computers and phones cannot reach this address. The original demo remains separate on port 8443.

## Use the existing copy

1. Start Docker Desktop. Open `Team-Local.cmd` from the project folder on Windows. Choose **1** to start, **2** to check, **3** to create a recovery point or **4** to stop. The commands never target the original demo.
2. Use the [private account sheet](../deploy/.state/team/Accounts.txt) on this computer. It lists 53 fictional accounts. This computer uses a shared local test password. Fresh builds retain individual random passwords. Before any remote access, restore unique credentials, revoke local sessions and verify that the shared password no longer works. Keep the sheet and all of `deploy/.state` private.
3. If a browser warns about the local certificate, compare its SHA-256 fingerprint to the output of option **2**. Stop if they differ. The certificate is specific to this test and expires after 120 days. The Windows trust store is unchanged.
4. On first sign-in each administrator sets up MFA and saves their own recovery codes. Do not share the QR code. [Mailpit](http://127.0.0.1:18032) receives test email and alerts locally. Anyone who can read this mailbox can access password-reset links. Keep it local.

| Role | Example email | Check |
| --- | --- | --- |
| Student in A | ise.pilot.st01@hnu.test | Request a seat in MEC0001, group A |
| Faculty admin | ise.pilot.fa1@hnu.test | Review the request and confirm enrollment |
| Doctor | ise.pilot.d1@hnu.test | Upload a week 1 file to group A |
| Student in B | ise.pilot.st21@hnu.test | Confirm that the group A file stays private |
| Teaching assistant | ise.pilot.taa1@hnu.test | Publish an activity and mark work for the assigned section |
| Super admin | ise.pilot.sa@hnu.test | Check service health and audit history |

The pilot contains 40 students, six doctors, four teaching assistants, two faculty admins and one super admin. Its six courses have 12 groups and 16 sections. The grading worker is offline and has no Gemini key. Use fictional data only.

## Teaching and marks

1. Open **Teaching → Assessments → Add activity**. Pick **In class · enter marks only** to record a paper quiz or assignment, or choose the online option for a timed quiz or submission. Set the maximum score, save the draft and publish it. A teaching assistant picks one assigned section per activity, material or announcement.
2. Select a student, enter their points and click **Save mark**. The student sees the score after **Publish grades**. With several saved marks, use **Review saved grades** and check the names before publishing. Published marks are locked.
3. Open **Gradebook** for points earned, maximums, submission counts and attendance. A dash means unmarked. A zero is an actual mark. **Export Excel** respects the same section boundaries.
4. The course doctor can select **Enter mark** next to the student, enter the final mark out of 100 and submit it for review. Coursework and attendance never calculate the final mark. The faculty approves and publishes the result before it enters the transcript and GPA.

## Operate from a terminal

Run these commands from the project root. Choose one action at a time.

```sh
node deploy/team.mjs start
node deploy/team.mjs check
node deploy/team.mjs backup
node deploy/team.mjs stop
```

The check verifies the website, restricted endpoints, security headers, container ports, local credentials, scanner, recent backup and isolated grading networks. Keep Docker running until a backup finishes. Encrypted database and file recovery points are under `deploy/.state/team/vault`. Keys stay in the private state directory. Losing the computer or disk can lose both the data and recovery material. The ZIP is a rebuild kit and contains no live data, recovery points or credentials.

## Rebuild on a clean test computer only

Use Linux x86-64 containers, Docker Compose, Node.js 26.13.1 and OpenSSL. A first build needs internet access for packages and container images. Extract the ZIP in a new folder. Check the supplied ZIP checksum. Run the following from the extracted folder only on a Docker engine without an existing `hnu-team` project or volumes.

```sh
node --test deploy/prehost.test.mjs
node deploy/init.mjs team
node deploy/release.mjs team build teamready2
node deploy/release.mjs team up teamready2
node deploy/team.mjs check
```

Initialization generates new keys, passwords and certificates. Never initialize over a retained database. A fresh build uses the locks and image digests in this kit. Verify the new images before use. Keep the release already tested on this computer intact.

## Evidence and limits

The `drill` project rehearsed an upgrade from the previous schema. It checked five roles including MFA, approved an enrollment in the browser, uploaded a video, verified partial playback and denied access to a different group. After a recovery point it replaced the video and dropped the enrollment. Recovery into separate volumes restored the original enrollment and the exact video bytes. Both exercise stacks were stopped. They never used the team or demo volumes.

The local team smoke test stops at MFA enrollment for administrators so that the real testers retain their first setup. Remote devices, live GPS, external email delivery, real cloud grading, a public certificate and production capacity are outside this local test. Keep the original demo and all mailboxes private.
