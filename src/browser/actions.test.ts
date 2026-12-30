import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { call, data, open, ref, session, site } from "../testing/harness.ts";

test("a page is read, filled and sent in few calls", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/")] });
  assert.match(page, /# Form/);
  assert.ok(!page.includes("hunter2"), "a password must never be shown");
  const filled = await call(s, "act", { steps: [{ do: "fill", ref: ref(page, "Name"), value: "Alice" }, { do: "fill", ref: ref(page, "City"), value: "Pointe-Noire" }] });
  assert.match(filled, /= Alice/);
  assert.match(filled, /= Pointe-Noire/);
  assert.match(await call(s, "act", { steps: [{ do: "fill", ref: ref(filled, "City"), value: "Paris" }] }), /ERROR.*no such option.*Brazzaville/);
  const loaded = await call(s, "act", { steps: [{ do: "click", ref: ref(filled, "Load") }] });
  assert.match(loaded, /from the server/, "act waits for the call a click starts");
  assert.match(await call(s, "act", { steps: [{ do: "click", ref: ref(loaded, "Send") }] }), /Signed in/);
  assert.match(await call(s, "act", { steps: [{ do: "click", ref: "0:99" }] }), /ERROR.*read the page again/);
  assert.match(await call(s, "act", { steps: [{ do: "open", value: "file:///C:/Windows/win.ini" }] }), /ERROR.*only http/);
});

test("dialogs, downloads, tabs, logs, real clicks and pictures", async () => {
  const s = await session();
  let page = await call(s, "act", { steps: [open("/")] });
  page = await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Ask") }] });
  assert.match(page, /confirm "Sure\?" was accepted/);
  page = await call(s, "act", { steps: [{ do: "real_click", ref: ref(page, "Trusted") }] });
  assert.match(page, /"real"/);
  await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Break") }] });
  assert.match(await call(s, "logs"), /boom/);
  page = await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Get file") }] });
  let after = page;
  for (let i = 0; i < 10 && !after.includes("Downloaded"); i++) {
    await delay(200);
    after = await call(s, "read");
  }
  assert.match(after, /Downloaded: .*file\.csv/);
  page = await call(s, "read");
  page = await call(s, "act", { steps: [{ do: "click", ref: ref(page, "New tab") }] });
  assert.match(page, /Tab 2 of 2/);
  assert.match(await call(s, "act", { steps: [{ do: "close_tab" }] }), /# Form/);
  assert.match(await call(s, "screenshot"), /image/);
  assert.equal(await call(s, "evaluate", { code: "() => 1 + 1" }), "2");
  assert.equal(await call(s, "evaluate", { code: "document.title" }), '"Form"');
});

test("a page that asks to confirm leaving does not stop the session", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/unsaved")] });
  await call(s, "act", { steps: [{ do: "type", ref: ref(page, "Draft"), value: "text" }] });
  const next = await call(s, "act", { steps: [open("/")] });
  assert.match(next, /# Form/);
  assert.match(next, /confirm leaving/);
  await s.close();
});

test("a session refuses or answers the next question of a page", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/ask")] });
  const click = (name: string) => ({ do: "click", ref: ref(page, name) });
  const kept = await call(s, "act", { steps: [{ do: "refuse_next" }, click("Delete")] });
  assert.match(kept, /alert "Careful" was accepted[\s\S]*confirm "Delete\?" was refused[\s\S]*kept/);
  assert.match(await call(s, "act", { steps: [click("Delete")] }), /"Delete\?" was accepted[\s\S]*deleted/, "a refusal is used once");
  assert.match(await call(s, "act", { steps: [{ do: "answer_next", value: "Alice" }, click("Rename")] }), /answered "Alice"[\s\S]*name Alice/);
  assert.match(await call(s, "act", { steps: [{ do: "refuse_next" }, click("Rename")] }), /name null/);
  const mixed = await call(s, "act", { steps: [{ do: "answer_next", value: "Alice" }, { do: "refuse_next" }, click("Delete")] });
  assert.match(mixed, /1 refuse_next or answer_next not used yet[\s\S]*kept/);
  await call(s, "act", { steps: [{ do: "refuse_next" }, click("Slow")] });
  await delay(7000);
  assert.match(await call(s, "read"), /"Late\?" was refused[\s\S]*late no/);
  assert.match(await call(s, "act", { steps: [{ do: "refuse_next" }, { do: "click", ref: "0:99" }] }), /ERROR/);
  assert.match(await call(s, "act", { steps: [click("Delete")] }), /deleted/, "a refusal ends with the next act");
  await s.close();
});

test("a session refuses to leave a page with unsaved input", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/"), open("/unsaved")] });
  await call(s, "act", { steps: [{ do: "type", ref: ref(page, "Draft"), value: "text" }] });
  const home = ref(page, "Home");
  for (const step of [open("/"), { do: "back" }, { do: "click", ref: home }, { do: "real_click", ref: home }])
    assert.match(await call(s, "act", { steps: [{ do: "refuse_next" }, step] }), /^[^E][\s\S]*refused, it stays open[\s\S]*Draft[\s\S]*text/);
  assert.match(await call(s, "act", { steps: [open("/")] }), /# Form/);
  await s.close();
});

test("an open dialog hides the page behind it, not its messages", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/modal")] });
  assert.match(page, /"Confirm"/);
  assert.match(page, /Card refused/);
  assert.ok(!page.includes("Behind"));
  await s.close();
});

test("a tour pictures every page, with what shows on scroll", async () => {
  const s = await session();
  const answer = await call(s, "tour", { urls: [`${site}/long`, `${site}/wide`, "http://127.0.0.1:9/"], sizes: ["390x844"] });
  const lines = answer.split("\n");
  assert.equal(lines.length, 3);
  assert.match(lines[1], /too wide/);
  assert.match(lines[2], /failed/);
  assert.ok(readFileSync(lines[0].match(/: (\S.*?\.jpg)/)![1]).length > 1000);
  const late = await call(s, "tour", { urls: [`${site}/long`], sizes: ["390x844"] }).then(() => call(s, "evaluate", { code: "document.getElementById('late').style.background" }));
  assert.match(late, /rgb\(255, 0, 0\)|#f00/);
  await s.close();
});

test("fields say when they refuse a value, and nothing visible is left out", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/fields")] });
  assert.match(page, /"When" = 2026-01-05/, "inside display: contents");
  assert.match(page, /long END/, "a long text is not cut in silence");
  assert.match(await call(s, "act", { steps: [{ do: "fill", ref: ref(page, "When"), value: "31/12/2026" }] }), /ERROR.*write it like 2026-12-31[\s\S]*= 2026-01-05/);
  const ticked = await call(s, "act", { steps: [open("/fields")] });
  assert.match(await call(s, "act", { steps: [{ do: "fill", ref: ref(ticked, "Terms"), value: "true" }] }), /"Terms" \(checked\)/);
  writeFileSync(join(data, "photo.txt"), "x");
  const fields = await call(s, "read");
  assert.match(await call(s, "act", { steps: [{ do: "upload", ref: ref(fields, "Photo"), value: "photo.txt" }] }), /^photo\.txt$/m, "from the project folder");
  await s.close();
});

test("wait_text sees past a hidden copy and into frames", async () => {
  const s = await session();
  assert.doesNotMatch(await call(s, "act", { steps: [open("/twice"), { do: "wait_text", value: "Dashboard" }, { do: "wait_text", value: "Pay here" }] }), /ERROR/);
  await s.close();
});

test("a tour counts errors when the log is full and leaves the handlers of images alone", async () => {
  const s = await session();
  const lines = await call(s, "tour", { urls: [`${site}/noisy`, `${site}/noisy`, `${site}/image`], sizes: ["390x844"] });
  assert.match(lines.split("\n")[1], /210 new error/);
  assert.equal(await call(s, "evaluate", { code: "document.images[0].style.opacity" }), '"1"');
  await s.close();
});

test("the question of a background tab does not use up a refusal", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/ask")] });
  await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Slow") }, { do: "tab", value: "new" }] });
  const second = await call(s, "act", { steps: [open("/ask")] });
  const both = await call(s, "act", { steps: [{ do: "refuse_next" }, { do: "wait_text", value: "Delete" }] });
  assert.match(both, /not used yet/);
  await delay(7000);
  assert.match(await call(s, "read"), /"Late\?" was accepted/);
  await call(s, "evaluate", { code: `() => { [...document.querySelectorAll("button")].find((b) => b.textContent === "Delete").click() }` });
  assert.match(await call(s, "read"), /"Delete\?" was refused/);
  assert.match(second, /Tab 2 of 2/);
  await s.close();
});
