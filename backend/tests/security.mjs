import "dotenv/config";
import { cleanupMaterials, storedFiles, teachBothGroups } from "./material-storage.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { readFile, readdir, writeFile, utimes } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { TOTP } from "otpauth";
import request from "supertest";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/client.js";
import { localUrl } from "../prisma/local-db.mjs";
import { seed } from "../prisma/seed.mjs";

test("Security, revocation and file policy on isolated PostgreSQL", async (t) => {
  const url = localUrl();
  url.search = "";
  const schema = "secure_test_" + randomUUID().replaceAll("-", "");
  const options = { connectionString: url.href, options: "-c search_path=" + schema };
  const sql = new pg.Client(options);
  const db = new PrismaClient({ adapter: new PrismaPg(options, { schema }) });
  let reply = "stream: OK";
  const scanner = createServer((socket) => {
    socket.on("error", () => {});
    let buf = Buffer.alloc(0);
    socket.on("data", (data) => {
      buf = Buffer.concat([buf, data]);
      if (buf.subarray(0, 6).toString() === "zPING\0") {
        socket.end("PONG\0");
        return;
      }
      let i = 10;
      while (i + 4 <= buf.length) {
        const length = buf.readUInt32BE(i);
        if (!length) {
          socket.end(reply + "\0");
          return;
        }
        i += length + 4;
      }
    });
  });
  scanner.listen(0, "127.0.0.1");
  await once(scanner, "listening");
  process.env.MFA_KEY = randomBytes(32).toString("hex");
  process.env.STORAGE_MB = "1";
  process.env.CLAMD_HOST = "127.0.0.1";
  process.env.CLAMD_PORT = String(scanner.address().port);
  await sql.connect();
  await sql.query("CREATE SCHEMA " + schema);
  t.after(async () => {
    scanner.close();
    await cleanupMaterials();
    await db.$disconnect();
    await sql.query("DROP SCHEMA " + schema + " CASCADE");
    await sql.end();
  });
  const dir = new URL("../prisma/migrations/", import.meta.url);
  for (const folder of (await readdir(dir)).filter((n) => /^\d+_/.test(n)).sort()) {
    const migration = await readFile(new URL(folder + "/migration.sql", dir), "utf8");
    await sql.query(migration.replace('CREATE SCHEMA IF NOT EXISTS "public";', ""));
  }
  const { createApp } = await import("../dist/app.js");
  const { inviteFirst } = await import("../dist/invite.js");
  const { cleanup } = await import("../dist/modules/academics/storage.js");
  const mail = [];
  const send = async (to, purpose, code) => {
    mail.push({ to, purpose, code });
  };
  const api = request(createApp(db, send)),
    replica = request(createApp(db, send));
  const post = (path, data, client = api) => client.post("/api/v1/auth/" + path).send(data);
  const authorized = (who, path, method = "get") =>
    api[method]("/api/v1" + path).set("Authorization", "Bearer " + who.accessToken);
  const password = process.env.HNU_DEMO_PASSWORD;
  const email = "first-admin@hnu.test";
  const login = async (handle, status = 200) =>
    (await post("login", { email: handle, password }).expect(status)).body;
  const verify = async (factor, code, status = 200, reset = false) =>
    (await post("mfa/verify", { challenge: factor.challenge, code, reset }).expect(status)).body;
  let root;
  await t.test("single bootstrap, expiry, single-use recovery and revocation", async () => {
    const invite = () => inviteFirst(email, "Initial Admin", "مسؤول", db, send);
    await invite();
    await assert.rejects(invite);
    assert.equal(mail.length, 1);
    const payload = { email, password, code: mail[0].code };
    await post("activation/confirm", payload).expect(204);
    await post("activation/confirm", payload).expect(400);
    await assert.rejects(invite);
    const expired = await login(email, 202);
    await db.user.update({ where: { email }, data: { mfaUntil: new Date(0) } });
    await verify(expired, "000000", 401);
    const factor = await login(email, 202);
    assert.ok(!factor.accessToken && factor.setup.qr.startsWith("data:image/png"));
    const code = new TOTP({ secret: factor.setup.secret }).generate();
    root = await verify(factor, code);
    assert.equal(root.recoveryCodes.length, 8);
    assert.ok(
      !(await db.user.findUniqueOrThrow({ where: { email } })).mfaSecret.includes(factor.setup.secret),
    );
    await verify(factor, code, 401);
    const next = await login(email, 202);
    assert.equal(next.setup, null);
    await verify(next, code, 401);
    const recovered = await verify(next, root.recoveryCodes[0]);
    const again = await login(email, 202);
    await verify(again, root.recoveryCodes[0], 401);
    const sessions = (await authorized(recovered, "/auth/sessions").expect(200)).body.data;
    assert.equal(sessions.length, 2);
    await authorized(recovered, "/auth/sessions/" + sessions.find((s) => !s.current).id, "delete")
      .send({})
      .expect(204);
    await authorized(root, "/auth/me").expect(401);
    await verify(again, root.recoveryCodes[1], 204, true);
    await authorized(recovered, "/auth/me").expect(401);
    assert.ok((await login(email, 202)).setup);
  });
  await seed(db);
  await t.test("shared campus address, per-account counters and repeat attempts across servers", async () => {
    for (let i = 0; i < 45; i++)
      await post("password/forgot", { email: "missing" + i + "@hnu.test" }).expect(202);
    for (let i = 0; i < 4; i++)
      await post("password/forgot", { email: "limited@hnu.test" }, i % 2 ? api : replica).expect(
        i < 3 ? 202 : 429,
      );
    const factor = await login("admin.eng@hnu.test", 202);
    for (let i = 0; i < 7; i++)
      await post("mfa/verify", { challenge: factor.challenge, code: "BADBAD" }, i % 2 ? api : replica).expect(
        i < 6 ? 401 : 429,
      );
  });
  await t.test("faculty isolation, role change and account disable invalidate sessions", async () => {
    const factor = await login("admin.eng@hnu.test", 202);
    const admin = await verify(factor, new TOTP({ secret: factor.setup.secret }).generate());
    const events = (await authorized(admin, "/security/audit").expect(200)).body.data;
    assert.ok(events.length && events.every((e) => e.actor?.nameEn !== "Initial Admin" && !("reason" in e)));
    assert.equal((await authorized(admin, "/security")).body.data.service, null);
    await db.user.update({ where: { id: admin.user.id }, data: { role: "DOCTOR" } });
    await authorized(admin, "/auth/me").expect(401);
    const doc = await login("aly@hnu.test");
    await db.user.update({ where: { id: doc.user.id }, data: { state: "DISABLED" } });
    await authorized(doc, "/auth/me").expect(401);
  });
  await t.test("file screening, rejection, quota, cleanup and private versions", async () => {
    const [group] = await teachBothGroups(db);
    const doctor = await login("nour@hnu.test");
    const path = "/offerings/" + group.id + "/posts";
    const upload = (size = 50) =>
      authorized(doctor, path, "post")
        .field("kind", "MATERIAL")
        .field("title", "File")
        .field("weekNumber", "1")
        .attach("file", Buffer.concat([Buffer.from("%PDF-1.7"), Buffer.alloc(size)]), "notes.pdf");
    reply = "stream: Test-Signature FOUND";
    await upload().expect(415);
    reply = "stream: ERROR";
    await upload().expect(503);
    assert.equal((await storedFiles()).length, 0);
    reply = "stream: OK";
    await upload(700000).expect(201);
    await upload(400000).expect(413);
    const orphan = join(process.env.MATERIALS_DIR, randomUUID());
    await writeFile(orphan, "unused");
    await cleanup(db);
    assert.equal((await storedFiles()).length, 2);
    await utimes(orphan, new Date(0), new Date(0));
    await cleanup(db);
    assert.equal((await storedFiles()).length, 1);
  });
});
