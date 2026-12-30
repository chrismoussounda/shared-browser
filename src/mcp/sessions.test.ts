import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { call, data, endSessions, open, ref, restartServer, session } from "../testing/harness.ts";

test("a named login survives sessions, a one-use token and a server restart, encrypted", async () => {
  let s = await session();
  await call(s, "act", { space: "tenant", steps: [open("/login")] });
  for (let i = 0; i < 3; i++) {
    await s.close();
    s = await session();
    assert.match(await call(s, "act", { space: "tenant", steps: [open("/account"), open("/account")] }), /My account/);
  }
  await delay(1200);
  await restartServer();
  assert.match(await call(s, "act", { space: "tenant", steps: [open("/account")] }), /My account/, "the same session goes on after a restart");
  const files = readdirSync(join(data, "logins")).filter((name) => !name.endsWith(".new"));
  assert.equal(files.length, 1);
  assert.ok(!readFileSync(join(data, "logins", files[0])).includes("refresh"));
  assert.match(await call(s, "close_space", { space: "tenant" }), /Closed/);
  writeFileSync(join(data, "logins", `${files[0]}.new`), "left by a killed server");
  await call(s, "close_space", { space: "tenant", forget_login: true });
  assert.equal(readdirSync(join(data, "logins")).length, 0);
  assert.match(await call(s, "act", { space: "tenant", steps: [open("/account")] }), /Signed out/);
  await call(s, "close_space", { space: "tenant" });
});

test("a session cannot enter the space of another one, nor of another project", async () => {
  await endSessions();
  await delay(300);
  const [a, b, other] = await Promise.all([session(), session(), session(tmpdir())]);
  await call(a, "act", { space: "tenant", steps: [open("/login")] });
  assert.match(await call(b, "read", { space: "tenant" }), /ERROR.*in use by another session/);
  assert.match(await call(b, "close_space", { space: "tenant" }), /ERROR.*another session/);
  assert.match(await call(other, "act", { space: "tenant", steps: [open("/account")] }), /Signed out/);
  assert.equal(await call(other, "spaces"), "tenant: yours, login kept");
  await call(b, "act", { steps: [open("/")] });
  assert.match(await call(b, "read", { space: "fourth" }), /ERROR.*All 3 spaces are in use/);
  await a.close();
  await delay(500);
  assert.match(await call(b, "act", { space: "tenant", steps: [open("/account")] }), /My account/, "free again once its session ended");
  await call(b, "close_space", { space: "tenant", forget_login: true });
});

test("a session in a folder of a repository finds its logins, and uploads from where it works", async () => {
  const web = join(data, "repo", "apps", "web");
  mkdirSync(join(data, "repo", ".git"), { recursive: true });
  mkdirSync(web, { recursive: true });
  writeFileSync(join(web, "photo.txt"), "photo");
  const top = await session(join(data, "repo"));
  await call(top, "act", { space: "owner", steps: [open("/login")] });
  await call(top, "close_space", { space: "owner" });
  const inside = await session(web);
  assert.match(await call(inside, "act", { space: "owner", steps: [open("/account")] }), /My account/);
  const fields = await call(inside, "act", { space: "owner", steps: [open("/fields")] });
  assert.match(await call(inside, "act", { space: "owner", steps: [{ do: "upload", ref: ref(fields, "Photo"), value: "photo.txt" }] }), /^photo\.txt$/m);
  await call(inside, "close_space", { space: "owner", forget_login: true });
});

test("a session killed without a goodbye frees its spaces", async () => {
  const s = await session();
  await call(s, "act", { space: "killed", steps: [open("/")] });
  process.kill((s.transport as StdioClientTransport).pid!);
  const next = await session();
  let answer = "";
  for (let i = 0; i < 12 && !/# Form/.test(answer); i++) {
    await delay(400);
    answer = await call(next, "act", { space: "killed", steps: [open("/")] });
  }
  assert.match(answer, /# Form/);
});
