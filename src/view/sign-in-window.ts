import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import type { Space } from "../browser/space.ts";
import { record } from "../common/journal.ts";
import { FROZEN, within } from "../common/within.ts";

const open = new WeakSet<Space>();

/**
 * Some sites, Google first, refuse a sign-in in a browser without a window.
 * Opens a real one on this PC, waits until the user closes it or gives control
 * back, then brings the login into the space.
 */
export async function signInByHand(space: Space): Promise<void> {
  // Two windows would overwrite each other's login.
  if (open.has(space)) return;
  open.add(space);
  try {
    void record("sign-in-window", { project: space.id.project, space: space.id.name });
    // With this flag Chrome outlives its last window, so the login can be read once, after the user is done.
    const browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--keep-alive-for-test"] });
    try {
      const start = await within(10_000, space.context.storageState({ indexedDB: true }), FROZEN);
      const context = await browser.newContext({ storageState: start, viewport: null });
      const page = await context.newPage();
      const address = space.page.url();
      if (/^https?:/.test(address)) await page.goto(address, { waitUntil: "commit" }).catch(() => {});
      while (context.pages().length > 0 && space.underUserControl) {
        space.setUserControl(true);
        await delay(700);
      }
      const state = await within(20_000, context.storageState({ indexedDB: true }), "the login could not be read from the window");
      await space.run(() => bringBack(space, state, address));
    } finally {
      await browser.close();
    }
  } finally {
    open.delete(space);
  }
}

async function bringBack(space: Space, state: Awaited<ReturnType<Space["context"]["storageState"]>>, address: string): Promise<void> {
  // An open page holds its databases, which would then never be replaced.
  for (const page of space.context.pages()) await page.goto("about:blank").catch(() => {});
  try {
    await within(20_000, space.context.setStorageState(state), "the login was only partly brought back");
  } catch (error) {
    // It clears the cookies first: without them the space would save itself signed out.
    await space.context.addCookies(state.cookies);
    console.error(error);
  }
  if (/^https?:/.test(address)) await space.page.goto(address, { waitUntil: "commit" }).catch(() => {});
  await space.saveNow();
}
