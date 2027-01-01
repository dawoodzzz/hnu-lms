// Exercise only the disposable, loopback-only security project with fictional users.
import { request } from "node:https";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
const local = (name) => readFileSync(new URL(".state/security/" + name, import.meta.url), "utf8").trim();
const origin = parseEnv(local("release.env")).ORIGIN;
assert.equal(origin, "https://localhost:8447");
const password = local("settings/demo"),
  ca = local("settings/web.crt");
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const sql = (q) =>
  docker(
    "exec",
    "hnu-security-db-1",
    "psql",
    "-XAtq",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "postgres",
    "-d",
    "hnu_pilot",
    "-c",
    q,
  );
const group = sql(
  "SELECT o.id FROM offerings o JOIN courses c ON c.id=o.course_id WHERE c.code='GEN0003' AND o.code='A'",
);
assert.match(group, /^[a-f0-9-]{36}$/);
const posts = "/offerings/" + group + "/posts";
const mib = 1048576;
function call(path, status, { token, method = "GET", data, upload, range, from = origin } = {}) {
  const headers = { Origin: from };
  if (token) headers.Authorization = "Bearer " + token;
  if (range) headers.Range = range;
  if (data) headers["Content-Type"] = "application/json";
  if (upload) headers["Content-Type"] = "multipart/form-data; boundary=hnu-test-form";
  return new Promise((resolve, reject) => {
    const req = request(origin + "/api/v1" + path, { ca, method, headers, family: 4 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          const body = Buffer.concat(chunks);
          const json = res.headers["content-type"]?.includes("application/json")
            ? JSON.parse(body.toString())
            : null;
          assert.equal(
            res.statusCode,
            status,
            method + " " + path + " returned " + res.statusCode + " " + (json?.error || ""),
          );
          if (status < 400) assert.ok(res.headers["x-request-id"]);
          resolve(json || body);
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on("error", reject);
    (async () => {
      if (!upload) return req.end(data ? JSON.stringify(data) : undefined);
      for (const [name, value] of Object.entries({
        kind: "MATERIAL",
        weekNumber: 1,
        title: "Security test",
        ...data,
      })) {
        req.write(
          '--hnu-test-form\r\nContent-Disposition: form-data; name="' + name + '"\r\n\r\n' + value + "\r\n",
        );
      }
      const [file, type, start, length] = upload;
      req.write(
        '--hnu-test-form\r\nContent-Disposition: form-data; name="file"; filename="' +
          file +
          '"\r\nContent-Type: ' +
          type +
          "\r\n\r\n",
      );
      req.write(start);
      const zeros = Buffer.alloc(mib);
      for (let left = length - start.length; left > 0; left -= mib) {
        if (!req.write(zeros.subarray(0, Math.min(left, mib)))) await once(req, "drain");
      }
      req.end("\r\n--hnu-test-form--\r\n");
    })().catch(reject);
  });
}
const login = async (name) =>
  (
    await call("/auth/login", 200, {
      method: "POST",
      data: { email: "ise.pilot." + name + "@hnu.test", password },
    })
  ).accessToken;
const doctor = await login("d3");
const student = await login("st01");
const other = await login("st21");
const pdf = (size = 400) => ["notes.pdf", "application/pdf", Buffer.from("%PDF-1.7\n%%EOF"), size];
const mp4 = (size) => [
  "video.mp4",
  "video/mp4",
  Buffer.from("000000146674797069736f6d0000000069736f6d", "hex"),
  size,
];
const create = async (upload, status = 201) => call(posts, status, { token: doctor, method: "POST", upload });
if (process.argv[2] === "outages") {
  const stop = (name) => docker("stop", "hnu-security-" + name + "-1");
  const start = (name) => docker("start", "hnu-security-" + name + "-1");
  const inbox = async () => (await (await fetch("http://127.0.0.1:18030/api/v1/messages")).json()).messages;
  let known = new Set((await inbox()).map((m) => m.ID));
  async function notified(pattern) {
    for (let i = 0; i < 36; i++) {
      const found = (await inbox().catch(() => [])).find((m) => !known.has(m.ID) && pattern.test(m.Subject));
      if (found) {
        known.add(found.ID);
        console.log("Mailpit received", found.Subject);
        return found;
      }
      await wait(2500);
    }
    throw Error("Missing test alert " + pattern);
  }
  const before = sql("SELECT count(*) FROM course_posts");
  try {
    stop("scanner");
    await create(pdf(), 503);
    assert.equal(sql("SELECT count(*) FROM course_posts"), before);
    await notified(/Check .*scanner/);
  } finally {
    start("scanner");
  }
  try {
    docker("exec", "hnu-security-backup-1", "touch", "/status/failed");
    await notified(/Check .*backup/);
  } finally {
    docker("exec", "hnu-security-backup-1", "rm", "-f", "/status/failed");
  }
  try {
    stop("api");
    await notified(/Check .*api/);
  } finally {
    start("api");
  }
  try {
    stop("mail");
    await wait(31000);
  } finally {
    start("mail");
  }
  const delivered = await notified(/Service recovered|Check .*mail/);
  const details = await (await fetch("http://127.0.0.1:18030/api/v1/message/" + delivered.ID)).json();
  assert.match(details.Text, /mail/);
  console.log("API, mail, scanner and failed-backup alert checks passed.");
} else {
  await call("/security/audit", 403, { token: student });
  await call("/auth/refresh", 403, { method: "POST", data: {}, from: "https://example.invalid" });
  const a = (await create(pdf())).data;
  const url = posts + "/" + a.id,
    media = "/auth/materials/" + group + "/" + a.id + "/file";
  await call(media, 404, { token: other });
  await call(url + "/versions", 403, { token: student });
  await call(url, 415, {
    token: doctor,
    method: "PATCH",
    data: { revision: 1 },
    upload: ["invalid.pdf", "image/jpeg", Buffer.from("%PDF-1.7"), 70],
  });
  assert.equal((await call(media, 200, { token: student })).length, 400);
  const b = await call(url, 200, { token: doctor, method: "PATCH", data: { revision: 1 }, upload: mp4(600) });
  const prior = (await call(url + "/versions", 200, { token: doctor })).data;
  assert.equal(prior.length, 1);
  assert.equal(prior[0].fileSize, 400);
  assert.ok(!("fileKey" in prior[0]));
  assert.equal((await call(media, 206, { token: student, range: "bytes=5-11" })).length, 7);
  const restore = url + "/versions/" + prior[0].id + "/restore";
  await call(restore, 409, { token: doctor, method: "POST", data: { revision: 1 } });
  await call(restore, 204, { token: doctor, method: "POST", data: { revision: b.data.revision } });
  assert.equal((await call(media, 200, { token: student })).length, 400);
  console.log(
    "Private download, range, version restore, scope, conflict, MIME rejection and origin checks passed.",
  );
  if (process.argv[2] === "sizes") {
    for (const [format, limit] of [
      [pdf, 50],
      [mp4, 512],
    ]) {
      const length = limit * mib;
      const post = await create(format(length));
      assert.equal(post.data.fileSize, length);
      console.log(limit, "MiB accepted after screening");
      await create(format(length + 1), 413);
      console.log(limit, "MiB + 1 byte rejected");
    }
  }
}
