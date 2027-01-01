# HNU LMS | Phase 10 launch guide

**Release `ready10a` · Linux x86-64 · 1 January 2027**

The local rehearsal used synthetic records and a local mail server. The university deployment still needs an approved Linux host, a working domain with a trusted certificate, institutional mail and a named administrator. Keep the firewall restricted to the launch operators until the checks below pass. No university users should be imported during this rehearsal.

## What goes to the server

Use only the generated `HNU-ready10a-linux-amd64` directory. The five Docker images run the web portal, API, database, migrations and grading worker. The package includes a version manifest, checksums, Compose configuration and operator scripts. The virus scanner is a separate pinned dependency. Do not copy the Windows project directory, any pilot accounts, the development database, private review settings, certificates or uploaded files.

Use a dedicated Linux x86-64 host with Node.js 26, OpenSSL, Docker Engine with the containerd image store, current Compose v2 or later, Linux containers, a correct clock and encrypted storage. Use a restricted operator shell with root privileges to initialize file ownership. Reserve TCP 443 for the portal. Permit outbound name resolution, scanner updates and the approved mail connection. Verify that the operator and the host can resolve the portal name to this server. Protect the host's published Docker ports at the network firewall.

## 1. Verify and install

Transfer the directory through a trusted channel. Compare the SHA-256 digest of `SHA256SUMS` with the copy on the release workstation. From the package root, run each command in order and stop on any failure.

```sh
set -eu
umask 077
sha256sum -c SHA256SUMS
docker load --input images.tar.gz
docker pull clamav/clamav:stable@sha256:46eb6eaa5c37f92e472b9347090a5bb09f6d2ed57a0fce36af0843ddea98eddd
```

Supply the following values through the protected operator environment. The live initializer generates its own application, database, grading and backup secrets. Never put private keys or passwords in the repository, command history or chat.

| Variable | Required value |
| --- | --- |
| `HNU_DOMAIN` | Lowercase portal hostname without path, port or scheme |
| `HNU_CERT`, `HNU_KEY` | Absolute paths to a trusted PEM full chain, leaf first, and its matching private key. More than 14 days of validity must remain. |
| `HNU_DOMAINS` | Approved email domains, separated by commas. Include the first administrator's exact domain. |
| `HNU_SMTP_HOST`, `HNU_SMTP_PORT` | Institutional mail server with STARTTLS on 587 by default or implicit TLS on 465 |
| `HNU_SMTP_USER`, `HNU_SMTP_PASSWORD` | Both values for authenticated mail, or neither for a trusted relay |
| `HNU_FROM`, `HNU_ALERT_TO` | Approved sender and monitored operations mailbox |
| `HNU_LOCAL_VAULT` | Set to `1` for encrypted backups on this host. Leave `HNU_VAULT` unset. |
| `HNU_ATTENDANCE_CAMPUS` | Leave unset until the university confirms its campus boundaries. Manual attendance remains available. |

## 2. Start a clean installation

Run initialization **once**. Store the generated `deploy/.state/live` securely. Preserve the backup keys in restricted custody. The runtime uses Docker bind mounts and private parent directories. Keep those permissions intact. Remove the SMTP password from the launch shell after initialization.

```sh
export HNU_LOCAL_VAULT=1
node deploy/init.mjs live
unset HNU_SMTP_PASSWORD
node deploy/release.mjs live preflight ready10a
node deploy/release.mjs live up ready10a
node deploy/release.mjs live check ready10a
```

Preflight checks the release image identities, scanner, protected settings, certificates and Compose configuration. Startup applies migrations to the separate live database and starts monitoring and local backups. A failed check blocks the next step. Investigate the error before repeating a command. A change of Docker image store can alter the observed image identities. Keep the tested release manifest intact.

## 3. Activate the first Super Admin

Set `ADMIN_EMAIL`, `ADMIN_NAME_EN` and `ADMIN_NAME_AR` to the approved administrator's details. The invitation command verifies service health, backup freshness, mail and release identity first. **This step sends one real activation message.** Run it only after the administrator confirms access to the mailbox.

```sh
node deploy/release.mjs live invite ready10a "$ADMIN_EMAIL" "$ADMIN_NAME_EN" "$ADMIN_NAME_AR"
```

Use the code within ten minutes, set a unique password, sign in and configure the authenticator. Store the recovery codes securely. An expired first invitation can be retried for the same email. Once the first administrator activates, further accounts go through the normal administration screen.

```sh
node deploy/release.mjs live readiness ready10a
node deploy/release.mjs live backup ready10a
```

Readiness checks service health, container bindings, the monitor heartbeat, mail, scanner, recent backup, release images and migration history. It rejects pilot markers and requires an active, verified Super Admin with MFA. Confirm the actual activation email and operations mailbox delivery. Check the Security screen and test approved accounts from an independent device. Verify camera permission and attendance on campus before enabling the location rule. Confirm faculty and section access, course registration, a file upload and download, grade publication and logout. Keep AI grading offline until a new private provider credential and the university's data policy are approved.

## 4. Operate and recover

- Inspect the Super Admin security panel and delivery of alerts. Certificate warnings begin 14 days before expiry. Keep a separate calendar reminder for the database certificate. If the host or SMTP service is down, email alerts may be delayed or unavailable.
- To renew the web certificate, set `HNU_CERT` and `HNU_KEY` to the replacement files and run `node deploy/release.mjs live renew-tls ready10a` during maintenance. The helper validates the new pair, recreates the two readers, checks HTTPS and attempts to restore the prior pair on failure. Repeat readiness afterwards.
- The backup service attempts a recovery point about every five minutes. Database and file backups are encrypted on this same host. Losing the disk or the keys can mean permanent loss. Record the point printed by the backup command before each change.
- Before an update, keep the earlier manifest, Docker images, private state and a recovery point. Use `node deploy/release.mjs live rollback PREVIOUS_VERSION` only with identical migration history and database image. Verify readiness against that version. Never use a destructive schema reset.
- For recovery, use a separate isolated Linux machine with empty recovery volumes, the matching release, original private settings, keys and local vault. Set `POINT` to a recorded point name. Run `node deploy/release.mjs live restore ready10a "$POINT"` and `node deploy/release.mjs live check-restore ready10a`. Compare enrollments, published marks and file hashes. Recovery revokes existing sessions and disables outbound mail, automated processing and grading. The recovery portal stays on loopback. End with `node deploy/release.mjs live stop-restore ready10a`. A recovery exercise does not replace the live service automatically.

## Reproduce the workstation tests from the source checkout

Use dedicated `launch` and `acceptance` profiles only. The first simulates a clean installation on loopback with STARTTLS and a captured mailbox. The second uses fictional users and deliberately changes enrollment and media to verify recovery. Existing profiles keep their state. A new destructive recovery exercise needs fresh, empty recovery volumes on an isolated test host.

```sh
node --test deploy/prehost.test.mjs deploy/live-check.test.mjs
node deploy/test-linux-init.mjs ready10a
node deploy/release.mjs launch up ready10a
node frontend/tests/launch.https.mjs
node deploy/release.mjs launch readiness ready10a
node deploy/release.mjs launch stop ready10a
```

These commands assume the tested images and initialized local profiles exist. From a fresh checkout, initialize both local profiles first, build the version once, then use the acceptance workflow below. The real `live` profile is never initialized on the workstation.

```sh
node deploy/release.mjs acceptance up ready10a
node deploy/qa-check.mjs acceptance
node frontend/tests/pilot.https.mjs acceptance prepare ready10a
docker restart hnu-acceptance-db-1 hnu-acceptance-api-1 hnu-acceptance-web-1
node deploy/release.mjs acceptance up ready10a
node frontend/tests/pilot.https.mjs acceptance restart ready10a
node deploy/release.mjs acceptance stop ready10a
POINT=$(node -p "require('./deploy/.state/acceptance/check.json').point")
node deploy/release.mjs acceptance restore ready10a "$POINT"
node frontend/tests/pilot.https.mjs acceptance verify ready10a
node deploy/release.mjs acceptance stop-restore ready10a
```

The export command `node deploy/production-kit.mjs ready10a` checks both rehearsal records and refuses to overwrite an existing release. Choose a new version for any rebuild and repeat the checks with that version.
