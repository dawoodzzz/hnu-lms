import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { startPortal } from "./portal-fixture.mjs";

// A temporary schema and two random loopback ports avoid races with Vite. The empty page supplies
// the React origin. All fetches, preflights, cookies and API responses are real.
test("browser loads a student's courses and schedule after reload, then signs out", async () => {
  let fixture;
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome", headless: true });
  const web = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><title>HNU local API check</title>");
  });
  try {
    web.listen(0, "127.0.0.1");
    await once(web, "listening");
    const origin = "http://127.0.0.1:" + web.address().port;
    fixture = await startPortal({ webOrigin: origin });
    const base = fixture.origin + "/api/v1";
    const password = process.env.HNU_DEMO_PASSWORD;
    assert.ok(password);
    const context = await browser.newContext({ timezoneId: "Africa/Cairo" });
    const page = await context.newPage();
    page.on("requestfailed", req => console.warn(new URL(req.url()).pathname, req.failure()?.errorText));
    await page.goto(origin + "/");
    const signed = await page.evaluate(async ({ base, password }) => {
      const r = await fetch(base + "/auth/login", {
        method: "POST", credentials: "include", redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "2026-01-03-00001@hnu.test", password }),
      });
      return { status: r.status, role: (await r.json()).user?.role };
    }, { base, password });
    assert.deepEqual(signed, { status: 200, role: "STUDENT" });
    assert.ok((await context.cookies(base + "/auth/refresh"))
      .some(c => c.name === "hnu_refresh" && c.httpOnly && c.sameSite === "Strict"));
    await page.reload();
    const result = await page.evaluate(async base => {
      const post = (path, token) => fetch(base + path, {
        method: "POST", credentials: "include", redirect: "error", body: "{}",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      });
      const refresh = await post("/auth/refresh");
      if (!refresh.ok) throw new Error("Cookie refresh failed: " + refresh.status);
      const { accessToken } = await refresh.json();
      const read = path => fetch(base + path, { headers: { Authorization: "Bearer " + accessToken } });
      const data = async path => {
        const response = await read(path);
        if (!response.ok) throw new Error(path + " returned " + response.status);
        return (await response.json()).data;
      };
      let summary;
      try {
        const terms = await data("/me/terms");
        const term = terms.find(t => t.season === "FALL" && t.startYear === 2026);
        if (!term) throw new Error("Missing demo term");
        const query = "?termId=" + term.id;
        const [offerings, enrollments, schedule] = await Promise.all(
          ["/offerings", "/me/enrollments", "/me/schedule"].map(path => data(path + query)));
        const course = offerings.find(o => o.course.code === "CSE101");
        const feed = await data("/offerings/" + course.id + "/posts");
        summary = {
          correctTerm: [...offerings, ...enrollments, ...schedule].every(x => x.termId === term.id),
          courses: offerings.map(o => o.course.code).sort(),
          credits: enrollments.reduce((sum, e) => sum + e.credits, 0),
          rooms: schedule.map(m => m.room), hasPosts: feed.posts.length > 0,
        };
      } finally {
        const logout = await post("/auth/logout", accessToken);
        if (logout.status !== 204 || await logout.text()) throw new Error("Expected an empty logout response");
      }
      return { ...summary, afterLogout: (await read("/auth/me")).status,
        refreshAfterLogout: (await post("/auth/refresh")).status };
    }, base);
    assert.deepEqual(result, {
      correctTerm: true, courses: ["CSE101", "MATH101"], credits: 6,
      rooms: ["ENG-102", "ENG-201", "LAB-01"], hasPosts: true,
      afterLogout: 401, refreshAfterLogout: 401,
    });
  } finally {
    await browser.close();
    web.close();
    await fixture?.stop();
  }
});
