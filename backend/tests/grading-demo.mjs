// Explicit, opt-in smoke test. The only caller builds a fictional worksheet
// in an isolated database. Credentials never enter the test runner.
import { spawn } from "node:child_process";
const invoke = `
import { readFileSync } from "node:fs";
if(process.env.NODE_ENV!=="staging" || process.env.POSTGRES_DB!=="hnu_pilot" || process.env.WEB_ORIGIN!=="https://localhost:8443") process.exit(2);
// This process only needs the grading client, never a database or auth session.
process.env.DATABASE_URL="postgresql://test@localhost/unavailable?sslmode=verify-full&sslrootcert=/run/secrets/db-ca";
process.env.AUTH_SECRET="0".repeat(64);
process.env.MFA_KEY="0".repeat(64);
const {requestGrading}=await import("./dist/grading/client.js");
const job=JSON.parse(readFileSync(0,"utf8"));
if(!["status","test","grade"].includes(job.action)) process.exit(3);
try {
 const output=await requestGrading({app:{locals:{}}},job);
 console.log(JSON.stringify(output));
} catch(e) { console.log(JSON.stringify({failure:e.message}));process.exitCode=1; }
`;
export function demoGrader(job) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "docker",
      [
        "exec",
        "-i",
        "hnu-demo-api-1",
        "node",
        "--input-type=module",
        "-e",
        invoke,
      ],
      {
        windowsHide: true,
        timeout: 110000,
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    let out = "";
    child.stdout.on("data", (buf) => {
      out += buf.toString();
    });
    child.once("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => {
      if (code)
        return reject(new Error("The local demo grading connection failed."));
      try {
        resolve(JSON.parse(out));
      } catch {
        reject(Error("Invalid worker response"));
      }
    });
    child.stdin.end(JSON.stringify(job));
  });
}
