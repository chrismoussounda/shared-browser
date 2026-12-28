import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { call, open, ref, session, site } from "../testing/harness.ts";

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
  assert.ok(readFileSync(lines[0].match(/: (\S.*\.jpg)/)![1]).length > 1000);
  const late = await call(s, "tour", { urls: [`${site}/long`], sizes: ["390x844"] }).then(() => call(s, "evaluate", { code: "document.getElementById('late').style.background" }));
  assert.match(late, /rgb\(255, 0, 0\)|#f00/);
  await s.close();
});
