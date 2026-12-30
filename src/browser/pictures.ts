import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { paths } from "../common/config.ts";
import { FROZEN, within } from "../common/within.ts";
import { findScroller, hiddenInScroller, lowerBars, showEverything, waitForAnimations } from "./page-script.ts";
import type { Space } from "./space.ts";
import { waitForStable } from "./stable.ts";

export interface Size {
  width: number;
  height: number;
}

/** Taller pictures are shrunk before Claude sees them, until the text cannot be read. */
const PART_HEIGHT = 2000;
const MAX_PARTS = 10;
const JPEG = { type: "jpeg", quality: 70 } as const;

export async function takePicture(space: Space): Promise<Buffer> {
  await within(5000, space.page.evaluate(waitForAnimations, 1500), FROZEN).catch(() => {});
  return space.page.screenshot(JPEG);
}

/** The whole page from top to bottom, in one part or several. */
export async function takeFullPicture(space: Space): Promise<{ parts: Buffer[]; missing: number }> {
  const { page } = space;
  const size = page.viewportSize()!;
  let hidden = await within(5000, page.evaluate(findScroller), FROZEN);
  await within(20_000, page.evaluate(showEverything), FROZEN).catch(() => {});
  await waitForStable(space);
  const resized = hidden > 0;
  try {
    if (resized) {
      const extra = await within(5000, page.evaluate(hiddenInScroller), FROZEN);
      await page.setViewportSize({ width: size.width, height: Math.min(size.height + extra, PART_HEIGHT * MAX_PARTS) });
      await waitForStable(space);
      hidden = await within(5000, page.evaluate(hiddenInScroller), FROZEN);
      // A block of fixed height does not grow with the screen: a taller picture would only be blank.
      if (hidden >= extra) await page.setViewportSize(size);
    }
    const [width, height] = await within(5000, page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]), FROZEN);
    await within(5000, page.evaluate(lowerBars), FROZEN);
    const count = height <= PART_HEIGHT * 1.25 ? 1 : Math.min(Math.ceil(height / PART_HEIGHT), MAX_PARTS);
    const parts: Buffer[] = [];
    if (count === 1) parts.push(await page.screenshot({ ...JPEG, fullPage: true }));
    else
      for (let i = 0; i < count; i++) {
        const y = i * PART_HEIGHT;
        parts.push(await page.screenshot({ ...JPEG, fullPage: true, clip: { x: 0, y, width, height: Math.min(PART_HEIGHT, height - y) } }));
      }
    return { parts, missing: hidden + (count === 1 ? 0 : Math.max(height - count * PART_HEIGHT, 0)) };
  } finally {
    await within(5000, page.evaluate(() => window.__undoPicture?.()), FROZEN).catch(() => {});
    if (resized) await page.setViewportSize(size);
  }
}

export async function keepParts(parts: Buffer[], folder: string, name: string): Promise<string[]> {
  return Promise.all(parts.map((part, i) => keepPicture(part, folder, parts.length > 1 ? `${name}-part${i + 1}` : name)));
}

export async function keepPicture(picture: Buffer, folder: string, name: string): Promise<string> {
  const target = join(paths.files, folder);
  await mkdir(target, { recursive: true });
  const file = join(target, `${name}.jpg`);
  await writeFile(file, picture);
  return file;
}

const nameOf = (url: string) => {
  const { pathname, search } = new URL(url);
  return (pathname + search).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "home";
};

/** Pictures of several pages in several sizes; the space ends on its first size again. */
export async function tour(space: Space, urls: string[], sizes: Size[], folder: string): Promise<string[]> {
  const before = space.page.viewportSize();
  const lines: string[] = [];
  try {
    for (const size of sizes) {
      await space.page.setViewportSize(size);
      for (const [i, url] of urls.entries()) {
        if (space.underUserControl) return [...lines, "Stopped here: the user has taken control. The other pages were not pictured."];
        const errors = space.logCount;
        try {
          const response = await space.page.goto(url, { waitUntil: "load", timeout: 20_000 });
          await space.page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
          const wide = await within(5000, space.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), FROZEN);
          const { parts, missing } = await takeFullPicture(space);
          const files = await keepParts(parts, folder, `${size.width}-${String(i + 1).padStart(2, "0")}-${nameOf(url)}`);
          const notes = [
            response && response.status() >= 400 ? `status ${response.status()}` : "",
            space.page.url() === url ? "" : `ended on ${space.page.url()}`,
            missing > 0 ? `${missing} px of content are not pictured` : "",
            wide > 1 ? `${wide} px too wide` : "",
            space.logCount > errors ? `${space.logCount - errors} new error(s), see logs` : "",
          ].filter(Boolean);
          lines.push(`${size.width} ${url}: ${files.join(" , ")}${notes.length ? ` (${notes.join(", ")})` : ""}`);
        } catch (error) {
          lines.push(`${size.width} ${url}: failed, ${(error as Error).message.split("\n")[0]}`);
        }
      }
    }
  } finally {
    if (before) await space.page.setViewportSize(before);
  }
  return lines;
}
