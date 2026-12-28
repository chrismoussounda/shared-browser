import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { paths } from "../common/config.ts";
import { FROZEN, within } from "../common/within.ts";
import { showEverything, waitForAnimations } from "./page-script.ts";
import type { Space } from "./space.ts";

export interface Size {
  width: number;
  height: number;
}

export async function takePicture(space: Space, fullPage = false): Promise<Buffer> {
  const { page } = space;
  if (fullPage) await within(20_000, page.evaluate(showEverything), FROZEN).catch(() => {});
  await within(5000, page.evaluate(waitForAnimations, 1500), FROZEN).catch(() => {});
  return page.screenshot({ type: "jpeg", quality: 70, fullPage });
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
          const file = await keepPicture(await takePicture(space, true), folder, `${size.width}-${String(i + 1).padStart(2, "0")}-${nameOf(url)}`);
          const notes = [
            response && response.status() >= 400 ? `status ${response.status()}` : "",
            space.page.url() === url ? "" : `ended on ${space.page.url()}`,
            wide > 1 ? `${wide} px too wide` : "",
            space.logCount > errors ? `${space.logCount - errors} new error(s), see logs` : "",
          ].filter(Boolean);
          lines.push(`${size.width} ${url}: ${file}${notes.length ? ` (${notes.join(", ")})` : ""}`);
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
