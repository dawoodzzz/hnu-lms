# HNU LMS | Smart attendance

## Try the local release

Open [Teaching or Coursework](https://localhost:8443/teaching?tab=attendance) on the demo computer. Use separate browser profiles for staff and students. The portal shares a session across tabs in one profile. After an upgrade, reload an existing tab once.

For a Tuesday example, select **LAB303 · Group A**. Choose the lecture or the Innovation Lab session. The course doctor can open either register. The assigned teaching assistant can open only the lab. Pick a student enrolled in LAB303. The private demo account list is separate from this guide.

1. Under **Teaching → Attendance**, select the course, meeting and date. Dates follow the class weekday in Cairo.
2. **Manual** is the default. Choose marks, review highlighted edits and select **Save attendance**. An existing mark needs a correction reason.
3. **No attendance** applies to the selected date. Confirm the exclusion. Switching back restores any saved marks.
4. **Smart QR** is available on the scheduled day. Staff choose when to open the window. The default is 10 minutes with late arrivals from minute 5. Use 0 for no late cutoff. Select **Start smart attendance** and **Show full screen**. The projector shows a rotating code and aggregate counts without student names.
5. Under **Coursework → Attendance**, the enrolled student selects the same course and meeting, taps **Scan attendance**, allows camera and location access, then points the camera at the current code. The page confirms the recorded status. A forwarded QR by itself does not satisfy the campus check.
6. If the camera is unavailable, the student can request staff review. When location access fails, scan the QR to send a review request. Staff can choose **Review requests**, verify presence in person, set a mark and save. Students may retry while the window is open.
7. **End attendance** stops scanning. Switching to Manual also stops scanning and retains existing marks. Review unresolved requests separately. **Mark remaining absent** prepares unsaved changes and excludes review requests. Nothing automatically converts an unsuccessful scan into an absence.

The **Attended** column counts present and late marks. The report lists absences and excuses separately. Blank and skipped classes do not count. Attendance never assigns academic points or denies exam access.

## Location and privacy

The demo uses the [HNU campus polygon](https://www.openstreetmap.org/way/1225604018) from [© OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright). It covers the HNU site. HNU must verify the perimeter before real use. The boundary identifies campus presence approximately and cannot distinguish individual rooms or independently establish the student's identity.

The server accepts a reading at most 60 seconds old with up to 10 seconds of forward clock skew. To qualify, its reported accuracy must be 75 metres or better and its entire uncertainty circle must fit inside the perimeter. An ambiguous, stale or outside reading leaves the student unmarked for review. Camera frames remain in the browser. Coordinates are evaluated on the server and discarded. The database stores a decision and timestamp for each session and enrollment. There is no device lock or continuous location tracking.

**Production configuration.** The API reads `ATTENDANCE_CAMPUS` from the deployment environment. Empty means the pilot polygon on non-production instances and no smart check-in in production. Set `confirmed-hnu` only after confirming the bundled boundary, or provide an approved JSON polygon as an array of latitude and longitude pairs. Use `off` to disable smart check-in. Invalid configuration disables the smart option. Manual and skipped dates remain available. Restart the API after changing the setting.

## Field check before real use

Keep the demo bound to the local computer. A phone opening localhost would connect to itself. Use an isolated network-accessible HTTPS instance with a trusted certificate and dedicated test accounts. Do not expose shared demo credentials. Test the following on both Android and iPhone.

- Inside a teaching building, scan once and retry. Confirm one record and the proper present or late status.
- Near a gate and outside campus, check the review path. Test denied location, denied camera and a weak indoor fix.
- Close or switch to Manual during a scan. Verify that later scans cannot change marks and staff can finish the register.
- Confirm that the projected QR changes every 15 seconds and a classmate in a different section cannot check in.

## Automated checks

The API suite uses a disposable PostgreSQL schema. The browser test exercises real QR image generation, video decoding, permission failure, a dropped network request, an outside reading, a successful retry and date exclusions. Its camera feed and geolocation are simulated in Chromium.

From the backend directory run `npm test`. From the frontend directory run `npm run build` and `node --test tests/attendance.browser.mjs`. To verify the running local pilot without marking students, run `node tests/attendance-demo.https.mjs` from the frontend directory.

[Doctor view](HNU-Smart-Attendance-Doctor.png) · [Mobile student view](HNU-Smart-Attendance-Student.png)
