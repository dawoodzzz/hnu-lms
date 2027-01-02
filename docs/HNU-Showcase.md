# Temporary browser demo

Use this copy for supervised testing with fictional records and submissions. Anyone with the link can reach the login page. The LMS protects the course data. This copy has its own database, files, login secrets and mock mailbox. The grading worker has no internet access. The existing demo and Tailscale review remain separate.

## On the presentation laptop

Keep Docker Desktop running and the laptop online and awake. From the project root run

```powershell
node deploy/showcase.mjs status
node deploy/showcase.mjs start
node deploy/showcase.mjs stop
```

- Use `status` to display the current login link.
- Use `start` after restarting Docker or the computer. Wait for the login link, then open it in a private browser window. The hostname normally changes when the connector restarts.
- Use `stop` at the end of testing to close the internet link. The local data remains available for the next session.

Use the private file `deploy/.state/showcase/Accounts.txt` on the laptop. Its first line contains the link from the latest start. Give each tester their own row through a private channel. The initial password stops working if changed. Administrators must set up MFA. Never share the full file or upload real student data.

## First start on another machine

Use a Docker host with Node.js, OpenSSL and the built HNU images. Pass the local image tag on the first start, for example `node deploy/showcase.mjs start review-1f270f5` if those images are installed. Later starts use the recorded version. The launcher initializes a separate pilot, sets the API origin to the exact new HTTPS address, verifies the local deployment and connects only its web container to the tunnel. There is no need to publish local ports or install a client on the testers' devices.

Cloudflare [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) provide temporary links for development. Keep a local demonstration available in case the network or the temporary service is unavailable.
