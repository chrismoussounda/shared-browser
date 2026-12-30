import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, data, open, ref, session } from "../testing/harness.ts";

test("a page is read once its chained calls and fade-ins are over", async () => {
  const s = await session();
  const waited = await call(s, "act", { steps: [open("/fading"), { do: "wait_text", value: "Most viewed" }] });
  assert.match(waited, /Most viewed[\s\S]*Your week/);
  const inMenu = await call(s, "act", { steps: [open("/fading"), { do: "wait_text", value: "To do" }] });
  assert.match(inMenu, /Your week/, "a text already there does not cut the wait short");
  assert.match(inMenu, /Below the fold/);
  assert.doesNotMatch(inMenu, /Closed (menu|drawer)/);
  await s.close();
});

test("wait_text says when the text is there but hidden", async () => {
  const s = await session();
  assert.match(await call(s, "act", { steps: [open("/modal"), { do: "wait_text", value: "Behind" }] }), /ERROR.*in the page but hidden/);
  await s.close();
});

test("a call that never ends is named, and waited for only once", async () => {
  const s = await session();
  assert.match(await call(s, "act", { steps: [open("/poll")] }), /Still loading.*GET .*\/never[\s\S]*# Poll/);
  const start = Date.now();
  await call(s, "act", { steps: [{ do: "press", value: "Tab" }] });
  assert.ok(Date.now() - start < 2500, `${Date.now() - start} ms`);
  await s.close();
});

test("rows made clickable by script have a ref, and keep their text and buttons", async () => {
  const s = await session();
  let page = await call(s, "act", { steps: [open("/rows")] });
  assert.match(page, /"Notifications" shows "5 new"/);
  assert.doesNotMatch(page, /\] (clickable )?label/, "a label is not a second control");
  page = await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Visit A Confirmed") }] });
  assert.match(page, /^first row$/m);
  assert.match(page, /"Open B", with:\n.*Visit B/);
  page = await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Menu B") }] });
  assert.match(page, /^menu$/m);
  assert.match(await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Open B") }] }), /^second row$/m);
  await s.close();
});

test("scroll moves the content, not the menu in the corner", async () => {
  const s = await session();
  await call(s, "act", { steps: [open("/shell"), { do: "scroll", value: "700" }] });
  const tops = "['main', 'aside'].map((e) => document.querySelector(e).scrollTop).join()";
  assert.equal(await call(s, "evaluate", { code: tops }), '"700,0"');
  const menu = ref(await call(s, "read"), "Menu");
  await call(s, "act", { steps: [{ do: "scroll", ref: menu, value: "300" }, { do: "scroll", value: "100" }] });
  assert.equal(await call(s, "evaluate", { code: tops }), '"700,400"');
  await s.close();
});

test("upload takes several files, through the button that asks for them", async () => {
  const s = await session();
  for (const name of ["one.txt", "two.txt"]) writeFileSync(join(data, name), "x");
  const page = await call(s, "act", { steps: [open("/photos")] });
  assert.match(await call(s, "act", { steps: [{ do: "upload", ref: ref(page, "Add photos"), value: "one.txt | two.txt" }] }), /one\.txt\+two\.txt/);
  await s.close();
});

test("a long block that takes the focus keeps all its text and its rows", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/panel")] });
  assert.match(page, /LAST/);
  assert.ok(ref(page, "Row one") !== ref(page, "Row two"));
  await s.close();
});

test("wait_text sees text without a box and inside a component of the open dialog", async () => {
  const s = await session();
  assert.doesNotMatch(await call(s, "act", { steps: [open("/parts"), { do: "wait_text", value: "Saved" }, { do: "wait_text", value: "Accepted" }] }), /ERROR/);
  await s.close();
});

test("a page that replaces itself or streams its answer is read at the end", async () => {
  const s = await session();
  assert.match(await call(s, "act", { steps: [open("/redirect")] }), /Drawn later/);
  assert.match(await call(s, "act", { steps: [open("/stream")] }), /one two END/);
  await s.close();
});
