import { resolve } from "node:path";
import type { Frame } from "playwright-core";
import { z } from "zod";
import { clickRef, fillRef, readFrame, waitForQuiet } from "./page-script.ts";
import type { Space } from "./space.ts";

export const stepSchema = z.object({
  do: z.enum(["open", "click", "real_click", "fill", "type", "press", "hover", "upload", "wait_text", "scroll", "back", "tab", "close_tab", "size"]),
  ref: z.string().optional().describe("Element ref from the last read, such as 0:12"),
  value: z.string().optional().describe("Address, text, key, file path, tab number, pixels, or WIDTHxHEIGHT, depending on the step"),
});
export type Step = z.infer<typeof stepSchema>;

const READ_LIMIT = 8000;

export async function read(space: Space, offset = 0): Promise<string> {
  const { page } = space;
  const parts = await Promise.all(page.frames().map((frame, i) => frame.evaluate(readFrame, i).catch(() => "")));
  const text = parts.filter(Boolean).join("\n");
  const pages = space.context.pages();
  const head = [`${await page.title().catch(() => "")} | ${page.url()}`];
  if (pages.length > 1) head.push(`Tab ${pages.indexOf(page) + 1} of ${pages.length}`);
  head.push(...space.dialogs.splice(0), ...space.files.splice(0).map((file) => `Downloaded: ${file}`));
  const cut = text.slice(offset, offset + READ_LIMIT);
  const rest = text.length - offset - cut.length;
  return [...head, cut, ...(rest > 0 ? [`[${rest} more characters, read again with offset ${offset + cut.length}]`] : [])].join("\n");
}

function frameOf(space: Space, ref: string): Frame {
  const frame = space.page.frames()[Number(ref.split(":")[0])];
  if (!frame) throw new Error("this ref is gone, read the page again");
  return frame;
}

async function element(space: Space, ref: string) {
  const handle = await frameOf(space, ref).evaluateHandle((r) => window.__refs?.get(r)?.deref(), ref);
  const found = handle.asElement();
  if (!found) throw new Error("this ref is gone, read the page again");
  return found;
}

function expectOk(result: string): void {
  if (result === "gone") throw new Error("this ref is gone, read the page again");
  if (result.startsWith("covered")) throw new Error(`${result}: close what covers it, or use real_click`);
  if (result !== "ok") throw new Error(result);
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Runs an action, then waits for the calls it started and for the page to stop moving. */
async function settle(space: Space, action: () => Promise<unknown>): Promise<void> {
  const before = new Set(space.pending);
  await action();
  await delay(30);
  const end = Date.now() + 3000;
  while (Date.now() < end && [...space.pending].some((r) => !before.has(r))) await delay(20);
  await space.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
  await space.page.evaluate(waitForQuiet, 1000).catch(() => {});
  if (space.downloading.size > 0) await Promise.race([Promise.all(space.downloading), delay(10_000)]);
}

function need(step: Step, field: "ref" | "value"): string {
  const given = step[field];
  if (given === undefined) throw new Error(`"${field}" is missing`);
  return given;
}

async function perform(space: Space, step: Step): Promise<void> {
  const { page } = space;
  switch (step.do) {
    case "open": {
      const url = new URL(need(step, "value"));
      if (!/^https?:$/.test(url.protocol) && url.href !== "about:blank") throw new Error("only http and https addresses can be opened");
      return settle(space, () => page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30_000 }));
    }
    case "click": {
      const ref = need(step, "ref");
      return settle(space, async () => {
        const result = await frameOf(space, ref).evaluate(clickRef, ref).catch((error: Error) => {
          // The click itself can replace the page before it answers.
          if (/navigat|destroyed|detached/i.test(error.message)) return "ok";
          throw error;
        });
        expectOk(result);
      });
    }
    case "real_click": {
      const target = await element(space, need(step, "ref"));
      return settle(space, () => target.click({ timeout: 4000 }));
    }
    case "hover": {
      const target = await element(space, need(step, "ref"));
      return settle(space, () => target.hover({ timeout: 4000 }));
    }
    case "fill": {
      const ref = need(step, "ref");
      return settle(space, async () => expectOk(await frameOf(space, ref).evaluate(fillRef, [ref, need(step, "value")] as [string, string])));
    }
    case "type": {
      const target = await element(space, need(step, "ref"));
      return settle(space, async () => {
        await target.focus();
        await page.keyboard.type(need(step, "value"), { delay: 15 });
      });
    }
    case "press":
      return settle(space, () => page.keyboard.press(need(step, "value")));
    case "upload": {
      const target = await element(space, need(step, "ref"));
      return settle(space, () => target.setInputFiles(resolve(need(step, "value"))));
    }
    case "wait_text":
      await page.getByText(need(step, "value")).first().waitFor({ timeout: 15_000 });
      return;
    case "scroll":
      return settle(space, () => page.mouse.wheel(0, Number(step.value ?? 600)));
    case "back":
      return settle(space, () => page.goBack({ waitUntil: "domcontentloaded" }));
    case "tab": {
      const wanted = need(step, "value");
      const next = wanted === "new" ? await space.context.newPage() : space.context.pages()[Number(wanted) - 1];
      if (!next) throw new Error("no such tab");
      space.page = next;
      return;
    }
    case "close_tab":
      if (space.context.pages().length === 1) throw new Error("this is the last tab, use close_space");
      return page.close();
    case "size": {
      const [width, height] = need(step, "value").split("x").map(Number);
      if (!width || !height) throw new Error("give the size as WIDTHxHEIGHT");
      return settle(space, () => page.setViewportSize({ width, height }));
    }
  }
}

export async function act(space: Space, steps: Step[]): Promise<string> {
  for (const [i, step] of steps.entries()) {
    try {
      await perform(space, step);
    } catch (error) {
      const why = (error as Error).message.split("\n")[0];
      throw new Error(`Step ${i + 1} (${step.do}) failed: ${why}. ${i} step(s) before it were done.\n\n${await read(space).catch(() => "")}`);
    }
  }
  return read(space);
}
