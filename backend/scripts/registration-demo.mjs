// A local rehearsal portal with synthetic records, isolated cookies and a temporary database schema.
import { startPortal } from "../tests/portal-fixture.mjs";
const demo = await startPortal({ registrationDemo: true });
console.log("Registration demo running at " + demo.origin + "/registration");
console.log(
  "Use a separate browser profile for " + demo.origin + "/requests. Press Ctrl+C to discard demo records.",
);
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await demo.stop();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
