import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { call, open, session } from "../testing/harness.ts";

test("a frozen page is reported and does not keep its space", async () => {
  const s = await session();
  await call(s, "act", { space: "stuck", steps: [open("/frozen")] });
  await delay(1000);
  assert.match(await call(s, "read", { space: "stuck" }), /ERROR.*may be frozen/);
  assert.match(await call(s, "close_space", { space: "stuck", forget_login: true }), /Closed/);
  assert.match(await call(s, "act", { space: "stuck", steps: [open("/")] }), /# Form/);
});
