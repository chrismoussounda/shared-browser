import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const data = mkdtempSync(join(tmpdir(), "shared-browser-pool-"));
Object.assign(process.env, { SHARED_BROWSER_DATA: data, SHARED_BROWSER_MIN_FREE_MB: "150" });
const { Pool } = await import("./pool.ts");

const pool = new Pool();
after(async () => {
  await pool.shutdown();
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const id = (name: string) => ({ project: data, name, kept: false });

test("a Chrome slow to stop delays no close and does not take the next space with it", async () => {
  const first = await pool.open(id("first"), "a");
  const chrome = first.context.browser()!;
  const stop = chrome.close.bind(chrome);
  const release = Promise.withResolvers<void>();
  chrome.close = () => release.promise.then(() => stop());

  const closed = pool.close(first, "test").then(() => "closed");
  assert.equal(await Promise.race([closed, delay(5000, "still waiting")]), "closed");

  const next = await pool.open(id("next"), "a");
  const ended = new Promise((r) => chrome.once("disconnected", r));
  release.resolve();
  await ended;
  assert.deepEqual(await pool.list(), [next]);
  assert.equal(await next.page.evaluate("1 + 1"), 2);
  await pool.close(next, "test");
});

test("Chrome stays up while another space is still saving its login", async () => {
  const slow = await pool.open(id("slow"), "a");
  const quick = await pool.open(id("quick"), "b");
  const saving = Promise.withResolvers<void>();
  slow.saveNow = () => saving.promise;

  const closing = pool.close(slow, "test");
  await pool.close(quick, "test");
  assert.equal(slow.context.browser()!.isConnected(), true);
  assert.equal(await slow.page.evaluate("1 + 1"), 2);
  saving.resolve();
  await closing;
  await pool.shutdown();
  assert.equal(slow.context.browser()!.isConnected(), false);
});

test("a space at work is never the one closed to make room", async () => {
  const busy = await pool.open(id("busy"), "a");
  const release = Promise.withResolvers<void>();
  const job = busy.run(() => release.promise);
  busy["lastUsed"] = 0;
  assert.equal(busy.idleMs, 0);
  release.resolve();
  await job;
  await busy.run(async () => {});
  await delay(20);
  assert.ok(busy.idleMs > 0 && busy.idleMs < 5000);
  await pool.close(busy, "test");
});

test("closing an old space leaves the newer one of the same name", async () => {
  const old = await pool.open(id("same"), "a");
  await pool.close(old, "test");
  const newer = await pool.open(id("same"), "b");
  await pool.close(old, "test");
  assert.deepEqual(await pool.list(), [newer]);
  await pool.close(newer, "test");
});

test("nothing opens for a session that has ended", async () => {
  await pool.closeOwnedBy("gone");
  await assert.rejects(pool.open(id("late"), "gone"), /has ended/);
});

test("a crashed tab is replaced and the session is told", async () => {
  const space = await pool.open(id("crash"), "a");
  const crashed = space.page;
  await crashed.goto("chrome://crash").catch(() => {});
  for (let i = 0; i < 200 && space.page === crashed; i++) await delay(100);
  assert.notEqual(space.page, crashed);
  assert.match(space.notes.join(), /crashed/);
  assert.equal(await space.page.evaluate("1 + 1"), 2);
  await pool.close(space, "test");
});
