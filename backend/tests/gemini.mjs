import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createService } from "../dist/grading/service.js";
import { gemini } from "../dist/grading/gemini.js";
import { GradingError, seal, unseal, model } from "../dist/grading/protocol.js";
const secret = randomBytes(32).toString("hex");
const key = "credential-example-not-a-secret";
test("Only tested credentials replace the encrypted university key", async () => {
  const dir = await mkdtemp(join(tmpdir(), "grading-test-"));
  try {
    const service = createService(dir, secret, async (candidate) => {
      if (candidate !== key) throw new GradingError("invalid");
      return { configured: true };
    });
    assert.deepEqual(await service({ action: "status" }), {
      configured: false,
    });
    await assert.rejects(service({ action: "test" }), { code: "missing" });
    await service({ action: "replace", key });
    const bytes = await readFile(join(dir, "gemini.enc"));
    assert(!bytes.includes(key));
    await assert.rejects(
      service({ action: "replace", key: key + "-invalid" }),
      { code: "invalid" },
    );
    assert.deepEqual(await readFile(join(dir, "gemini.enc")), bytes);
    assert.deepEqual(await service({ action: "test" }), { configured: true });
    assert.deepEqual(await service({ action: "status" }), { configured: true });
    const packet = seal(secret, "request-v1", "abc");
    assert.throws(() => unseal(secret, "reply-v1", packet));
    packet[28] ^= 1;
    assert.throws(() => unseal(secret, "request-v1", packet));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
const fake =
  (data, status = 200) =>
  async (url, options) => {
    assert.equal(
      url,
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        model +
        ":generateContent",
    );
    assert.equal(options.headers["x-goog-api-key"], key);
    assert(!options.body.includes(key));
    assert.equal(options.redirect, "error");
    return Response.json(data, { status });
  };
const output = (text, finishReason = "STOP") => ({
  candidates: [{ finishReason, content: { parts: [{ text }] } }],
});
test("Synthetic probe verifies the exact expected score and rejects malformed or incomplete output", async () => {
  const ok = JSON.stringify({
    assessable: true,
    scores: [{ id: "1.1", awarded: 1 }],
  });
  assert.deepEqual(await gemini(key, undefined, fake(output(ok))), {
    configured: true,
  });
  for (const data of [
    output(ok, "MAX_TOKENS"),
    output("not JSON"),
    output("{}"),
    output(ok.replace('":1}', '":2}')),
    {},
    output(JSON.stringify({ assessable: false, scores: [] })),
  ])
    await assert.rejects(gemini(key, undefined, fake(data)), GradingError);
});
test("Quota, outage and rejected keys never echo provider errors", async () => {
  for (const [status, code] of [
    [429, "quota"],
    [503, "busy"],
    [403, "invalid"],
    [400, "invalid"],
  ])
    await assert.rejects(
      gemini(key, undefined, fake({ message: key }, status)),
      (e) => e.code === code && !e.message.includes(key),
    );
});

test("Quota pauses the shared worker without extra cloud calls or key changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "grading-quota-"));
  let calls = 0,
    time = 1000;
  try {
    const service = createService(
      dir,
      secret,
      async () => {
        if (++calls === 2) throw new GradingError("quota");
        return { configured: true };
      },
      () => time,
    );
    await service({ action: "replace", key });
    await assert.rejects(service({ action: "test" }), { code: "quota" });
    time += 59999;
    for (let i = 0; i < 30; i++)
      await assert.rejects(service({ action: "grade" }), { code: "quota" });
    assert.equal(calls, 2);
    assert.deepEqual(await service({ action: "status" }), { configured: true });
    time++;
    await service({ action: "test" });
    assert.equal(calls, 3);
    const old = process.env.GRADING_OFFLINE;
    try {
      process.env.GRADING_OFFLINE = "true";
      for (const action of ["replace", "grade", "test"])
        await assert.rejects(service({ action, key }), { code: "worker" });
      assert.equal(calls, 3);
    } finally {
      if (old === undefined) delete process.env.GRADING_OFFLINE;
      else process.env.GRADING_OFFLINE = old;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("Privacy checks cover Arabic labels, separated numbers, identifiers and e-mail", async () => {
  const { inspectText } = await import("../dist/grading/pdf.js");
  for (const text of [
    "إسـم الطَّالب: مثال",
    "الرقم الجامعى : ١٢٣",
    "Student No. # 34",
    "abc @ example . test",
    "۹۲ ۱ ۲۲-۰۰۴۵",
    "Zara_Test",
    "١٢٣٤٥٦٧٨",
    "كود الطالب: 12",
  ])
    assert.throws(() => inspectText(text, ["Zara Test"]), { code: "blocked" });
  inspectText("x = 1234 + 5678. الحل بالتعويض", ["Zara Test"]);
});
test("Usage logs contain only model, timing, token count and outcome on a refused answer", async () => {
  const entries = [],
    original = console.log;
  try {
    console.log = (text) => entries.push(JSON.parse(text));
    await assert.rejects(
      gemini(
        key,
        undefined,
        fake({
          ...output(JSON.stringify({ assessable: false, scores: [] })),
          usageMetadata: { totalTokenCount: 36 },
          privateNote: key,
        }),
      ),
      { code: "unclear" },
    );
  } finally {
    console.log = original;
  }
  assert.deepEqual(entries, [
    {
      event: "gemini_request",
      model,
      tokens: 36,
      outcome: "unclear",
      ms: entries[0].ms,
    },
  ]);
});
