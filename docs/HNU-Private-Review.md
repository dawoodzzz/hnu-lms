# HNU LMS private review

This package runs a separate demonstration for approved project members and supervisors. It creates a new database with fictional records, generates individual passwords on the target host, captures mail locally and keeps AI grading offline. Use synthetic assignments and submissions only. The university production profile is separate.

## Before provisioning

Check the [Google Cloud trial](https://cloud.google.com/free/docs/free-cloud-features) in Billing. Proceed only with an active Free Trial account and a positive credit balance. Stop if Google requires a paid upgrade. Record the actual end date and remaining credit. Stop the VM when no review is scheduled if credits are running low. Disks and reserved addresses can continue consuming credit. Export any needed work before expiry.

Use a dedicated Linux x86-64 VM with Docker Engine and Compose v2, Node 26, OpenSSL, unzip and Tailscale. Allow room for ClamAV signature updates, build layers and local backups. Use a fresh project directory on persistent storage. Use IAP for administrator SSH. Leave public web and database ingress closed.

## Private access

Use a separate private network, enforce a default-deny policy and give only the approved identities access to TCP 443 on the review machine. Remove any broad allow rules before sharing. Keep SSH, the test mailbox and other ports restricted to the operator. Check [sharing](https://tailscale.com/docs/features/sharing) and plan eligibility before inviting anyone. Each reviewer needs their own approved Tailscale identity, the client and an assigned LMS account. Never use Funnel or a public tunnel for this profile.

## First launch

Verify the archive checksum against the operator's local copy, extract into an empty directory, then run as the operator with Docker permissions. The machine must already be connected to its private network with HTTPS enabled. Use the real machine DNS name. Build with a fresh immutable version on this host.

```sh
set -eu
sha256sum -c SHA256SUMS
node --test deploy/prehost.test.mjs
export HNU_REVIEW_HOST="$(tailscale status --json | node -pe 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).Self.DNSName.replace(/[.]$/, "")')"
node deploy/init.mjs review
node deploy/release.mjs review build review1
node deploy/release.mjs review up review1
node deploy/qa-check.mjs review
tailscale serve --bg https+insecure://127.0.0.1:8451
tailscale serve status
```

[Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) terminates trusted HTTPS at the private hostname. The self-signed upstream is confined to loopback. The API checks the browser origin against that exact private address. Keep the machine name stable. The local CLI checks verify the upstream and the application. Test the private URL separately from an approved device and verify that an unapproved device cannot reach the service.

The operator keeps `deploy/.state/review/Accounts.txt` private. Give each reviewer only their assigned account through a secure channel. Admins enroll in MFA at first login. Never upload the state directory or share the entire file. Revoke both network access and LMS sessions when a reviewer leaves.

## Windows private review

On a workstation with the dedicated review client already paired, run `node deploy/review-access.mjs start` from the project root to reconnect the current release. This uses the private gateway and its approved identities. Leave public forwarding disabled. Do not run the VM's host-level Serve commands on this workstation.

If Windows reserves the default port `8451`, check that `18451` is available on loopback. For the review profile only, set `TLS_PORT='18451'` in both `deploy/.state/review/release.env` and `deploy/.state/review/settings/environment`. Keep the private HTTPS origin and `BIND_HOST='127.0.0.1'` unchanged. Run the start command above, then `node deploy/qa-check.mjs review` and test the private URL from an approved device.

## Operation

Recheck with `node deploy/release.mjs review check review1`. Stop web access on the dedicated VM with `tailscale serve --https=443 off` and stop this stack with `node deploy/release.mjs review stop review1`. Restart with the same version and existing state using the up and Serve commands above. Do not reinitialize. Backups are local to the VM. Deleting the VM disk can destroy both data and backups.
