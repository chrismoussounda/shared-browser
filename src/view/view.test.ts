import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { base, call, data, endSessions, open, ref, session, site, view } from "../testing/harness.ts";

test("the local port refuses other pages and callers without the token", async () => {
  assert.equal((await fetch(`${base}/spaces`)).status, 401);
  assert.equal((await fetch(`${base}/mcp`, { method: "POST", body: "{}" })).status, 401);
  assert.equal((await fetch(`${base}/enter?key=00`)).status, 401);
  assert.equal((await view("/spaces", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await view("/spaces")).status, 200);
});

test("the link given to the user opens the view, even from another site", async () => {
  const chrome = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await chrome.newPage();
    await page.goto(site);
    await page.evaluate((url) => { location.href = url; }, `${base.replace("127.0.0.1", "localhost")}/enter?key=${readFileSync(join(data, "token"), "utf8")}`);
    await page.locator("#empty").waitFor();
    assert.equal(new URL(page.url()).pathname, "/");
  } finally {
    await chrome.close();
  }
});

test("the view speaks the language of the browser: French, or else English", async () => {
  const page = async (language: string) => (await view("/", { headers: { "accept-language": language } })).text();
  assert.match(await page("fr-FR,fr;q=0.9,en;q=0.8"), /<html lang="fr">[\s\S]*Prendre la main/);
  assert.match(await page("en-US,en;q=0.9,fr;q=0.8"), /<html lang="en">[\s\S]*Take control/);
  assert.doesNotMatch(await page("de-DE,de;q=0.9"), /Prendre|[éèêà]/);
  const refused = await fetch(base, { headers: { "accept-language": "fr" } });
  assert.match(await refused.text(), /Ouvrez cette page/);
});

test("the user watches, takes control, clicks, and gives back", async () => {
  await endSessions();
  await delay(300);
  const s = await session();
  await call(s, "act", { steps: [open("/")] });
  const [space] = (await (await view("/spaces")).json()) as { id: string }[];
  const input = (body: object) => view("/input", { method: "POST", body: JSON.stringify({ space: space.id, ...body }) });
  assert.equal((await input({ do: "click", x: 0.5, y: 0.5 })).status, 409);
  await input({ do: "take" });
  assert.match(await call(s, "act", { steps: [open("/")] }), /ERROR.*user has taken control/);
  assert.match(await call(s, "read"), /# Form/);
  assert.match(await call(s, "evaluate", { code: "1" }), /ERROR.*user has taken control/);
  assert.equal((await input({ do: "open", value: `${site}/login` })).status, 200);
  await delay(300);
  assert.match(await call(s, "read"), /Signed in/);
  const stream = await view(`/stream?space=${space.id}`);
  const first = await stream.body!.getReader().read();
  assert.match(Buffer.from(first.value!).toString(), /^data: \/9j\//);
  await input({ do: "give" });
  assert.match(await call(s, "act", { steps: [open("/")] }), /# Form/);
  const journal = readFileSync(join(data, "journal.jsonl"), "utf8");
  assert.match(journal, /user-took-control[\s\S]*user-gave-back/);
});

test("the user in control changes the size of the page, and the session is told", async () => {
  await endSessions();
  await delay(300);
  const s = await session();
  await call(s, "act", { steps: [open("/")] });
  const spaces = async () => (await (await view("/spaces")).json()) as { id: string; width: number; height: number }[];
  const [space] = await spaces();
  const input = (body: object) => view("/input", { method: "POST", body: JSON.stringify({ space: space.id, ...body }) });
  const size = { do: "size", width: 412, height: 780 };
  assert.equal((await input(size)).status, 409);
  await input({ do: "take" });
  assert.equal((await input({ do: "size", width: 412 })).status, 409);
  assert.equal((await input(size)).status, 200);
  assert.deepEqual((await spaces()).map((s) => [s.width, s.height]), [[412, 780]]);
  await input({ do: "give" });
  assert.match(await call(s, "read"), /the user set the page to 412x780/);
  assert.match(await call(s, "evaluate", { code: "innerWidth" }), /412/);
});

test("the view is told what the session does and where, never what it types", async () => {
  await endSessions();
  await delay(300);
  const s = await session();
  const page = await call(s, "act", { steps: [open("/?token=hidden")] });
  await call(s, "act", { steps: [{ do: "fill", ref: ref(page, "Name"), value: "my secret" }, { do: "press", value: "x" }, { do: "click", ref: ref(page, "Load") }] });
  const [space] = (await (await view("/spaces")).json()) as { id: string; working: boolean; leftMs: number }[];
  assert.deepEqual([space.working, space.leftMs], [true, 0]);
  const reader = (await view(`/stream?steps&space=${space.id}`)).body!.getReader();
  const told = Buffer.from((await reader.read()).value!).toString();
  await reader.cancel();
  const steps = JSON.parse(told.match(/^event: steps\ndata: (.*)$/m)![1]) as { text: string; x?: number; y?: number }[];
  assert.deepEqual(steps.map((step) => step.text), ["Opens /", "Fills in “Name”", "Presses a key", "Clicks “Load”"]);
  assert.ok(steps[3].x! > 0 && steps[3].x! < 1 && steps[3].y! > 0 && steps[3].y! < 1);
  assert.doesNotMatch(told, /my secret|hidden/);
  const picture = await view(`/thumbnail?space=${space.id}`);
  assert.equal(picture.headers.get("content-type"), "image/jpeg");
  assert.ok((await picture.arrayBuffer()).byteLength > 1000);
  assert.equal((await view("/thumbnail?space=none")).status, 404);
});

test("the view serves its own files and nothing else", async () => {
  for (const path of ["/style.css", "/main.js", "/icon.svg", "/fonts/barlow-semi-condensed-latin-500-normal.woff2"]) assert.equal((await view(path)).status, 200, path);
  for (const path of ["/index.html", "/fonts/OFL.txt", "/..%2fview.ts", "/constructor"]) assert.equal((await view(path)).status, 404, path);
  assert.equal((await fetch(`${base}/main.js`)).status, 401);
});

test("the user takes control in the page, clicks, types with accents, and gives back", async () => {
  await endSessions();
  await delay(300);
  const s = await session();
  await call(s, "act", { steps: [open("/")] });
  const [x, y] = JSON.parse(await call(s, "evaluate", { code: `() => { const b = document.querySelector("[name=name]").getBoundingClientRect(); return [(b.x + 20) / innerWidth, (b.y + b.height / 2) / innerHeight] }` })) as number[];
  const chrome = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await chrome.newPage({ viewport: { width: 1200, height: 800 } });
    const problems: string[] = [];
    page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
    page.on("pageerror", (error) => problems.push(error.message));
    await page.goto(`${base}/enter?key=${readFileSync(join(data, "token"), "utf8")}`);
    await page.locator("#picture[src]").waitFor();
    assert.equal(await page.locator("#wall .monitor").count(), 1);
    assert.equal(await page.locator("#wall .free").count(), 2);
    await page.click("#take");
    await page.locator("body.mine").waitFor();
    const box = (await page.locator("#picture").boundingBox())!;
    await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
    await page.keyboard.insertText("Zoé");
    await page.keyboard.press("Shift+Backspace");
    await page.keyboard.insertText("ë");
    await page.waitForResponse((response) => response.url().endsWith("/spaces"));
    await delay(500);
    assert.match(await page.locator("#detail").innerText(), /takes it back in [45]:\d\d/);
    await page.click("#take");
    await page.locator("body:not(.mine)").waitFor();
    assert.match(await call(s, "read"), /"Name" = Zoë/);
    const busy = call(s, "act", { steps: [{ do: "wait_text", value: "never there" }] });
    await delay(300);
    await page.click("#take");
    await page.locator("body.mine").waitFor();
    await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
    const asked = Date.now();
    await page.click("#take");
    await page.locator("body:not(.mine)").waitFor();
    assert.ok(Date.now() - asked < 4000, "giving back does not wait for the click still queued");
    await busy;
    assert.deepEqual(problems, []);
  } finally {
    await chrome.close();
  }
});

test("taking control stops a call that is already running", async () => {
  await endSessions();
  await delay(300);
  const s = await session();
  await call(s, "act", { steps: [open("/")] });
  const running = call(s, "act", { steps: [{ do: "wait_text", value: "Form" }, ...Array.from({ length: 20 }, () => open("/")), open("/login")] });
  await delay(400);
  const [space] = (await (await view("/spaces")).json()) as { id: string }[];
  await view("/input", { method: "POST", body: JSON.stringify({ space: space.id, do: "take" }) });
  assert.match(await running, /ERROR Step \d+ \(open\) failed: the user has taken control/);
  assert.doesNotMatch(await call(s, "read"), /Signed in/);
});
