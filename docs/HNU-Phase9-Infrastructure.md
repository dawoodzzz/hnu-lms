# Phase 9 | Free team pilot and deployment preparation

This page records the original pilot. Use the [Phase 10 launch guide](HNU-Phase10-Launch.md) for current release and recovery instructions.

**Helwan National University LMS · Engineering · 30 December 2026**  
**Status** — Hosting deferred. The [local team copy](HNU-Local-Team.md) uses release `teamready2`. Its website and test mailbox listen on this computer only. No remote access, cloud billing or external mail is configured for this copy.

**Goal** — Let the five project members test the complete LMS over a private HTTPS address with no out-of-pocket hosting cost. Keep the existing local demo unchanged. A successful trial demonstrates the workflows on another device. It does not establish production capacity or authorize real student use.

## 1. Choose the test environment

| Option | What the team gets | Conditions and limits |
| --- | --- | --- |
| **Preferred cloud trial — [Azure for Students](https://azure.microsoft.com/en-us/pricing/offers/ms-azr-0170p/)** | A separate x86-64 Linux VM that can run while the developer’s computer is off. Eligible students receive USD 100 in credit usable within 12 months. | The account holder must be at least 18, enrolled full-time at an eligible institution and able to verify academic status. No credit card is required at signup. Eligibility, available VM sizes and credit balance must be confirmed. The credit does not guarantee a year of continuous hosting. |
| **Local fallback — [Tailscale Personal](https://tailscale.com/pricing) and [Serve](https://tailscale.com/docs/features/tailscale-serve)** | A private HTTPS link to a separate test stack running on the developer’s computer. The free Personal plan supports up to six users for eligible personal, non-commercial use. | Each tester joins the private network. The computer, Docker and internet connection must stay on. This route provides remote access without a cloud server. |

**Current decision** — Keep all testing on the development computer until remote access is requested. The hosting choices above are future options. Do not assume a student credit, cloud account or paid service is available.

**Compatibility** — Select a Linux x86-64 host. The pinned ClamAV image in [Compose](../deploy/compose.yaml) lists only Linux AMD64 in its registry manifest. An ARM host would require a compatible scanner image and a repeat of the file-security tests. Keep scanning enabled.

## 2. Pilot architecture

```text
Five approved team members
        │ private HTTPS address
        ▼
Tailscale Serve on the selected host
        │ loopback only
        ▼
Nginx → React + Express API
                  ├── PostgreSQL 17 and private materials on persistent local volumes
                  ├── ClamAV for uploads
                  ├── Mailpit for test messages and alerts
                  └── Grading worker isolated from the internet
```

Use a private network for either route, subject to plan eligibility. Restrict testers to the LMS endpoint. Keep management access, Mailpit, PostgreSQL, the scanner and internal health endpoints private. Use a new project name, secrets, ports and volumes for the pilot. Never expose the current demo with its shared test password.

## 3. Implementation sequence

### 9.1 — Confirm eligibility and a zero-spend limit

1. The account owner verifies student status through the [official signup page](https://azure.microsoft.com/en-us/free/students/) using the university email. Verification codes and credentials stay with the owner.
2. If using Azure, check the subscription type, remaining credit, regional availability and VM quota. Estimate compute, disks, IP address and data transfer for the intended sessions in the [Azure calculator](https://azure.microsoft.com/en-us/pricing/calculator/). Keep the spending limit enabled and configure budget alerts.
3. Start with scheduled sessions. After each session, confirm **Stopped (deallocated)** in Azure. A guest shutdown alone can leave compute billable. Disks and networking may continue consuming credit even when compute is deallocated. See [Azure billing by VM state](https://learn.microsoft.com/en-us/azure/virtual-machines/states-billing).
4. For the local route, confirm Docker is running and that the host has sufficient free space. Agree when the host will be available.

**Exit check** — The team has an eligible host, a cost limit, a test window and someone responsible for shutting down the trial.

### 9.2 — Prepare a separate release

- Start with the tested `secureqa1` baseline. Exclude environment files, account exports, keys, uploads and deployment state from any private source repository or image transfer.
- The dedicated `team` profile currently accepts only `https://localhost:8449`. When remote access resumes, configure one approved HTTPS origin, keep the upstream bound to loopback and retest origin checks, secure cookies and administrator MFA.
- Adapt certificate and health checks for the private HTTPS hostname. Verify the local upstream certificate and avoid wildcard origins. Do not publish the API or database ports.
- Keep `GRADING_OFFLINE=true` and the isolated worker network. Use fictional accounts with individual credentials, sample courses and synthetic submissions. Do not copy the original demo database, shared passwords, Gemini key or real student work.
- Run the [release checks](../.github/workflows/release.yml) and verify the same image versions on the selected host. Keep the previous verified build available.

**Exit check** — An invited member can sign in from a second device. A device outside the private network cannot reach the portal. The original demo remains separate.

### 9.3 — Keep test data on the selected host

- Persist PostgreSQL and private uploads across application restarts. Keep any recovery points on the same host using the staging deployment’s local storage. Check free space before accepting videos.
- Record a local recovery point before updates. Test a restart, a file download and a recovery into disposable volumes. Loss of the host or its disk can erase all pilot records and local copies, so keep the test dataset reproducible.
- A future Linux live setup can opt into local encrypted recovery with `HNU_LOCAL_VAULT=1` at initialization. Leave `HNU_VAULT` unset for this mode. Existing mounted storage configurations keep their checks. A missing vault or marker must stop startup. Verify full recovery on the selected host before using live data.

**Exit check** — A test registration and an uploaded file survive a restart. The team can recreate the pilot from fictional fixtures.

### 9.4 — Test from desktop and mobile

| Scenario | Evidence required |
| --- | --- |
| Accounts and roles | Student, TA, doctor and both administrator roles sign in. Administrators complete MFA. A sign-out on other devices takes effect. |
| Registration | A student requests a course, the appropriate administrator approves it, and the schedule updates. |
| Teaching | A doctor publishes an assignment. Only the intended group sees it. A student uploads a PDF and the doctor publishes a manual score. |
| Files | Open a PDF, check a PowerPoint download and play a short video. Another group cannot access the content. |
| Attendance | Verify camera and location permissions over HTTPS on a phone. Test a rotating QR on campus when possible and confirm manual attendance still works. |
| Grading and reports | Confirm cloud requests remain disabled. Review a synthetic result and verify the Excel export contains only released marks. |
| Operations | Check local email delivery, service alerts, restart persistence and application rollback with compatible database migrations. |

**Exit check** — Record the build, devices, outcomes and unresolved defects. Stop the pilot if data crosses roles, a private service becomes public or a paid upgrade is required.

### 9.5 — Close the trial and prepare for Phase 10

- Review defects with the team, remove temporary access and confirm the final credit balance. Deallocate the VM between sessions. When the trial ends, review retained resources and obtain approval before deleting any data or disks.
- For a later university deployment, confirm the approved DNS name, TLS renewal, real SMTP, production secrets, a clean `hnu_live` database and the first Super Admin. Rehearse rollback and confirm monitoring before onboarding users.
- Keep Phase 7 performance work deferred. The trial establishes no peak-user capacity. Real academic records, student onboarding and opening registration remain in Phase 10.

**Project references** — [Security and QA](HNU-Phase2-Security.md#phase-8) · [Attendance field checks](HNU-Smart-Attendance.md) · [Grading verification](HNU-AI-Assisted-Grading.md) · [Deployment services](../deploy/compose.yaml)
