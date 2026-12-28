import { chromium } from "playwright-core";
import type { Space } from "../browser/space.ts";
import { record } from "../common/journal.ts";

/**
 * Some sites, Google first, refuse a sign-in in a browser without a window.
 * Opens a real one on this PC, waits until the user closes it, then brings the
 * login back into the space.
 */
export async function signInByHand(space: Space): Promise<void> {
  void record("sign-in-window", { project: space.id.project, space: space.id.name });
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  try {
    const context = await browser.newContext({ storageState: await space.context.storageState({ indexedDB: true }), viewport: null });
    const page = await context.newPage();
    const address = space.page.url();
    if (/^https?:/.test(address)) await page.goto(address, { waitUntil: "commit" }).catch(() => {});
    let state = await context.storageState({ indexedDB: true });
    // Nothing can be read once the last tab is closed, so keep the newest state while it is open.
    while (context.pages().length > 0) {
      await new Promise((r) => setTimeout(r, 700));
      space.setUserControl(true);
      state = await context.storageState({ indexedDB: true }).catch(() => state);
    }
    await space.context.setStorageState(state);
    await space.page.reload({ waitUntil: "commit" }).catch(() => {});
    await space.saveNow();
  } finally {
    await browser.close();
  }
}
