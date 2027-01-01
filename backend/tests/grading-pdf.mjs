import { test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

// No connection to the deployed worker, database, provider or grading secret.
test("Isolated PDF privacy and readability checks before any provider call", async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  const fixtures = {};
  try {
    const page = await browser.newPage();
    const examples = {
      english: "F = ma = 2 kg × 4 m/s² = 8 N",
      arabic:
        '<p dir="rtl">الحل باستخدام الطريقة البديلة</p><p>2x + 3 = 7 ⇒ x = 2</p>',
      name: '<p dir="rtl">اسم الطالب: مثال تجريبي</p>',
      id: '<p dir="rtl">الرقم الجامعي: ١٢٣٤٥</p>',
      digits: "۹۲۱ - ۲۲۰۰۹۹".replaceAll(" ", ""),
      email: "fictional.student@example.test",
      identity: "Zara Test",
      // Diagram only and pen strokes without searchable text must stay local.
      diagram:
        '<svg width="200" height="100"><path d="M5 5 L100 80 L5 80Z" stroke="black" fill="none"/></svg>',
      handwriting:
        '<canvas></canvas><script>const c=document.querySelector("canvas").getContext("2d"); c.moveTo(1,4); c.bezierCurveTo(10,55,35,0,50,30); c.stroke()</script>',
      blank: 'Readable first page<div style="break-before:page">&nbsp;</div>',
      long: Array.from(
        { length: 13 },
        () => '<p style="break-after:page">Page</p>',
      ).join(""),
    };
    for (const [key, html] of Object.entries(examples)) {
      await page.setContent(
        "<!doctype html><title>PrivateFileNameExample</title><body>" +
          html +
          "</body>",
      );
      fixtures[key] = (await page.pdf()).toString("base64");
    }
  } finally {
    await browser.close();
  }
  const script = String.raw`
    import assert from "node:assert/strict";
    import {readFileSync, readdirSync} from "node:fs";
    import {execFileSync} from "node:child_process";
    import {gemini} from "./dist/grading/gemini.js";
    const fixtures=JSON.parse(readFileSync(0,"utf8"));
    const job={action:"grade",answer:fixtures.arabic,reference:fixtures.english,exclude:["Zara Test"],instructions:"Allow equivalent methods.",criteria:[{id:"1.1",label:"Method",points:4}]};
    let calls=0;
    async function mock(url, request) {
      calls++;
      const data=JSON.parse(request.body);
      const files=data.contents[0].parts.filter(p=>p.inlineData);
      assert.equal(files.length,2);
      assert(!request.body.includes("Zara Test"));
      assert(!request.body.includes("exclude"));
      for(const part of files) {
        const input=Buffer.from(part.inlineData.data,"base64");
        const info=execFileSync("pdfinfo",["-"],{input,encoding:"utf8"});
        assert(!info.includes("PrivateFileNameExample"));
        assert(input.length>100);
      }
      return Response.json({candidates:[{finishReason:"STOP",content:{parts:[{text:JSON.stringify({assessable:true,scores:[{id:"1.1",awarded:0}]})}]}}]});
    }
    const send = params => gemini("synthetic", {...job,...params}, mock);
    for(const key of ["name","id","digits","email","identity"]) {
      await assert.rejects(send({answer:fixtures[key]}),{code:"blocked"},key);
    }
    for(const key of ["diagram","handwriting","blank","long"]) {
      await assert.rejects(send({answer:fixtures[key]}),{code:"pdf"},key);
    }
    await assert.rejects(send({answer:"broken"}),{code:"pdf"});
    await assert.rejects(send({reference:fixtures.email}),{code:"blocked"});
    await assert.rejects(send({instructions:"Student name: Person"}),{code:"blocked"});
    await assert.rejects(send({criteria:[{id:"1.1",label:"Zara Test",points:4}]}),{code:"blocked"});
    assert.equal(calls,0);
    assert.deepEqual((await send({})).scores,[{id:"1.1",awarded:0}]);
    assert.equal(calls,1);
    assert.deepEqual(readdirSync("/tmp").filter(s=>s.startsWith("grade-")),[]);
  `;
  const dir = fileURLToPath(new URL("../dist/grading", import.meta.url));
  const run = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--pull=never",
      "-i",
      "--network",
      "none",
      "--read-only",
      "--tmpfs",
      "/tmp:size=160m,mode=1777,noexec,nosuid,nodev",
      "--mount",
      "type=bind,src=" + dir + ",dst=/app/dist/grading,readonly",
      "--entrypoint",
      "node",
      process.env.HNU_OFFLINE_GRADER_IMAGE || "hnu-grader:batch1",
      "--input-type=module",
      "-e",
      script,
    ],
    { timeout: 90000, input: JSON.stringify(fixtures), encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.error?.message ?? run.stderr.slice(-1400));
});
