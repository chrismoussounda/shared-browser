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
