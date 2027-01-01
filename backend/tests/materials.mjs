import assert from "node:assert/strict";
import { test } from "node:test";
import { zipSync, strToU8 } from "fflate";
import { storedFiles, teachBothGroups } from "./material-storage.mjs";

const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF");
const pptx = Buffer.from(zipSync({
  "[Content_Types].xml": strToU8("<Types/>"), "ppt/presentation.xml": strToU8("<p:presentation/>"),
}));
const ppt = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.from("PowerPoint Document", "utf16le")]);
const video = Buffer.from("000000146674797069736f6d0000000069736f6d", "hex");

export function materialTests({ api, db, sql, login }) {
  const as = (s, path, method = "get") => api[method]("/api/v1" + path).set("Authorization", "Bearer " + s.accessToken);
  test("weekly materials stay within one teaching group even when the doctor and course are identical", async t => {
    const [a, b] = await teachBothGroups(db);
    const [teacher, other, studentA, labMate, studentB, waiting] = await Promise.all([
      "nour", "aly", "2026-01-03-00001", "2026-01-03-00002", "2026-02-01-00001", "2026-02-01-00002",
    ].map(login));
    const posts = "/offerings/" + a.id + "/posts";
    const sibling = "/offerings/" + b.id + "/posts";
    const data = { kind: "MATERIAL", title: "Lecture A", weekNumber: 3 };
    const create = () => as(teacher, posts, "post");
    const read = async (s, path) => (await as(s, path).expect(200)).body.data.posts;
    await t.test("group publishing requires the assigned doctor and invalid files leave no orphan", async () => {
      await as(studentA, posts, "post").send(data).expect(403);
      await as(other, posts, "post").send(data).expect(404);
      for (const extra of [{}, { url: "javascript:alert(1)" }, { url: "https://u:p@example.edu/" },
        { body: "x", weekNumber: 500 }, { body: "x", weekNumber: 0 }, { body: "x", levelId: a.id }]) {
        await create().send({ ...data, ...extra }).expect(400);
      }
      for (const [name, buffer] of [["fake.pdf", Buffer.from("bad")], ["bad.exe", pdf],
        ["fake.ppt", pdf], ["fake.mp4", pptx], ["bad.pptx", Buffer.from(zipSync({ "foo.xml": pdf }))]]) {
        await create().field(data).attach("file", buffer, name).expect(415);
      }
      await create().field({ ...data, weekNumber: 500 }).attach("file", pdf, "valid.pdf").expect(400);
      assert.deepEqual(await storedFiles(), []);
    });
    const { body: { data: post } } = await create().field({ ...data, url: "https://example.edu/one" })
      .attach("file", pdf, "محاضرة ١.pdf").expect(201);
    assert.equal(post.fileName, "محاضرة ١.pdf");
    assert.equal(post.weekNumber, 3);
    assert.equal(post.canEdit, true);
    assert.equal(post.revision, 1);
    assert.ok(!("fileKey" in post) && !("levelId" in post));
    const edit = posts + "/" + post.id;
    const file = "/auth/materials/" + a.id + "/" + post.id + "/file";
    const patch = () => as(teacher, edit, "patch");
    const change = { ...data, weekNumber: 4, title: "Revised", revision: post.revision };
    await t.test("both sections can view the same files but a different group cannot list, move, edit or download them", async () => {
      for (const member of [studentA, labMate]) {
        const row = (await read(member, posts)).find(p => p.id === post.id);
        assert.equal(row.canEdit, false);
        assert.ok(!("fileKey" in row));
        assert.deepEqual((await as(member, file).expect(200)).body, pdf);
      }
      const bPost = await as(teacher, sibling, "post").send({ ...data, title: "B only", url: "https://example.edu/b" }).expect(201);
      assert.ok((await read(studentB, sibling)).some(p => p.id === bPost.body.data.id));
      assert.ok(!(await read(studentA, posts)).some(p => p.title === "B only"));
      assert.ok(!(await read(teacher, sibling)).some(p => p.id === post.id));
      await as(studentB, posts).expect(404);
      for (const s of [studentB, other, waiting]) await as(s, file).expect(404);
      await api.get("/api/v1" + file).expect(401);
      await api.get("/api/v1" + file).set("Cookie", studentB.cookie).expect(404);
      await as(teacher, file.replace(a.id, b.id)).expect(404);
      await as(studentA, edit, "patch").send(change).expect(403);
      await as(other, edit, "patch").send(change).expect(404);
      await as(teacher, sibling + "/" + post.id, "patch").send(change).expect(404);
      await assert.rejects(sql.query("UPDATE course_posts SET offering_id=$1 WHERE id=$2", [b.id, post.id]), { code: "23514" });
      await assert.rejects(sql.query("UPDATE course_posts SET week_number=1000 WHERE id=$1", [post.id]), { code: "23514" });
    });
    await t.test("editing keeps the attachment, prevents lost edits and replaces PDF with PowerPoint", async () => {
      const [oldKey] = await storedFiles();
      const kept = await patch().send({ ...change, url: "", body: "New chapter" }).expect(200);
      assert.equal(kept.body.data.url, null);
      assert.equal(kept.body.data.fileName, post.fileName);
      assert.ok(kept.body.data.editedAt);
      await patch().field(change).attach("file", pptx, "old.pptx").expect(409);
      assert.deepEqual(await storedFiles(), [oldKey]);
      for (const [revision, name, buffer] of [[2, "slides.pptx", pptx], [3, "slides.ppt", ppt]]) {
        await patch().field({ ...change, revision }).attach("file", buffer, name).expect(200);
        await as(studentA, file).expect("Content-Disposition", /attachment/).expect("Content-Length", String(buffer.length)).expect(200);
        const row = (await read(studentA, posts)).find(p => p.id === post.id);
        assert.equal(row.title, change.title);
        assert.equal(row.weekNumber, 4);
        assert.equal(row.fileName, name);
        assert.equal(row.body, "New chapter");
        assert.equal((await storedFiles()).length, 1);
        assert.ok(!(await storedFiles()).includes(oldKey));
      }
    });
    await t.test("TA files require a current section assignment even for direct URLs", async()=>{
      const ta=await login("hana.ta"), otherTa=await login("amr.ta");
      const sectionId=(await db.enrollment.findFirstOrThrow({where:{offeringId:a.id,studentTerm:{student:{userId:studentA.user.id}}}})).sectionId;
      const upload={...data,sectionId,title:"Section one PDF"};
      await as(otherTa,posts,"post").field(upload).attach("file",pdf,"lab.pdf").expect(404);
      const own=(await as(ta,posts,"post").field(upload).attach("file",pdf,"lab.pdf").expect(201)).body.data;
      const path="/auth/materials/"+a.id+"/"+own.id+"/file";
      for(const who of [teacher,studentA,ta])await as(who,path).expect(200);
      for(const who of [otherTa,labMate]){
        await as(who,path).expect(404);
        assert.equal((await read(who,posts)).some(r=>r.id===own.id),false)
        await api.get("/api/v1"+path).set("Cookie",who.cookie).expect(404)
      }
      await as(ta,posts+"/"+own.id,"patch").send({...data,body:"Notes",revision:1,removeFile:true}).expect(200);
    });
    await t.test("session-based playback supports seeking, revocation, download and explicit attachment removal", async () => {
      await patch().field({ ...change, revision: 4 }).attach("file", video, "lecture.mp4").expect(200);
      const browser = () => api.get("/api/v1" + file).set("Cookie", studentA.cookie);
      await browser().set("Range", "bytes=4-7").expect(206).expect("Content-Range", "bytes 4-7/20")
        .expect("Content-Type", /video\/mp4/).expect("Content-Disposition", /inline/).expect("Cache-Control", /no-store/);
      await browser().set("Range", "bytes=10-").expect(206);
      await as(studentA, file + "?download=1").expect("Content-Disposition", /attachment/).expect(200);
      await as(studentA, "/auth/logout", "post").send({}).expect(204);
      await browser().expect(401);
      await patch().send({ ...change, revision: 5, removeFile: true }).expect(200);
      assert.deepEqual(await storedFiles(), []);
      await as(teacher, file).expect(404);
    });
  });
}
