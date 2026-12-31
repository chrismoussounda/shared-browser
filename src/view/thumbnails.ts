import type { CDPSession, Page } from "playwright-core";
import type { Space } from "../browser/space.ts";
import { FROZEN, within } from "../common/within.ts";

const FRESH_MS = 1500;
const LIMIT = 3000;

interface Thumbnail {
  at: number;
  page?: Page;
  cdp?: CDPSession;
  last?: Buffer;
  taking?: Promise<void>;
}

export class Thumbnails {
  private readonly known = new WeakMap<Space, Thumbnail>();

  async of(space: Space): Promise<Buffer | undefined> {
    let thumbnail = this.known.get(space);
    if (!thumbnail) this.known.set(space, (thumbnail = { at: 0 }));
    const current = thumbnail;
    if (!current.taking && Date.now() - current.at > FRESH_MS)
      current.taking = this.take(space, current).finally(() => {
        current.taking = undefined;
      });
    await current.taking?.catch(() => {});
    return current.last;
  }

  private async take(space: Space, thumbnail: Thumbnail): Promise<void> {
    if (thumbnail.page !== space.page) {
      const { page } = space;
      void thumbnail.cdp?.detach().catch(() => {});
      thumbnail.cdp = await within(LIMIT, space.context.newCDPSession(page), FROZEN);
      thumbnail.page = page;
    }
    const { data } = await within(LIMIT, thumbnail.cdp!.send("Page.captureScreenshot", { format: "jpeg", quality: 45 }), FROZEN).catch((error) => {
      void thumbnail.cdp?.detach().catch(() => {});
      thumbnail.page = undefined;
      thumbnail.at = Date.now();
      throw error;
    });
    thumbnail.last = Buffer.from(data, "base64");
    thumbnail.at = Date.now();
  }
}
