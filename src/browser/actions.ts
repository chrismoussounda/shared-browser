import { resolve } from "node:path";
import type { Frame } from "playwright-core";
import { z } from "zod";
import { config } from "../common/config.ts";
import { FROZEN, within } from "../common/within.ts";
import { canRead, clickRef, fillRef, locateRef, readFrame, waitForQuiet } from "./page-script.ts";
import type { Space } from "./space.ts";
import { delay, stillLoading, waitForStable } from "./stable.ts";

export const stepSchema = z.object({
  do: z.enum(["open", "click", "real_click", "fill", "type", "press", "hover", "upload", "wait_text", "scroll", "back", "tab", "close_tab", "size", "refuse_next", "answer_next"]),
  ref: z.string().optional().describe("Element ref from the last read, such as 0:12"),
  value: z.string().optional().describe("Address, text, key, file path (several separated by |), tab number, pixels, or WIDTHxHEIGHT, depending on the step"),
});
export type Step = z.infer<typeof stepSchema>;

const READ_LIMIT = 8000;
const ANSWER_LIMIT = 10_000;
const LOCATE_LIMIT = 1000;
const NAMED_KEY = /^(?:(?:Control|Shift|Alt|Meta|ControlOrMeta)\+)*(?:Enter|Escape|Tab|Space|Backspace|Delete|Home|End|Page(?:Up|Down)|Arrow(?:Up|Down|Left|Right)|F\d{1,2})$|^Control\+.$/;

export async function read(space: Space, offset = 0): Promise<string> {
  const { page } = space;
  const main = page.mainFrame();
  const readMain = () => within(ANSWER_LIMIT, main.evaluate(readFrame, 0), FROZEN);
  const parts = await Promise.all(
    page.frames().map((frame, i) =>
      frame === main
        ? readMain().catch(async (error: Error) => {
            // Only a page being replaced deserves a second try.
            if (!/navigat|destroyed/i.test(error.message)) throw error;
            await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
            return readMain();
          })
        : within(ANSWER_LIMIT, frame.evaluate(readFrame, i), FROZEN).catch(() => ""),
    ),
  );
  const text = parts.filter(Boolean).join("\n");
  const pages = space.context.pages();
  const head = [`${await within(ANSWER_LIMIT, page.title(), FROZEN).catch(() => "")} | ${page.url()}`];
  if (pages.length > 1) head.push(`Tab ${pages.indexOf(page) + 1} of ${pages.length}`);
  head.push(...stillLoading(space), ...space.notes.splice(0), ...space.files.splice(0).map((file) => `Downloaded: ${file}`));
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
  const handle = await within(ANSWER_LIMIT, frameOf(space, ref).evaluateHandle((r) => window.__refs?.get(r)?.deref(), ref), FROZEN);
  const found = handle.asElement();
  if (!found) throw new Error("this ref is gone, read the page again");
  return found;
}

function expectOk(result: string): void {
  if (result === "gone") throw new Error("this ref is gone, read the page again");
  if (result.startsWith("covered")) throw new Error(`${result}: close what covers it, or use real_click`);
  if (result !== "ok") throw new Error(result);
}

async function settle(space: Space, action: () => Promise<unknown>): Promise<void> {
  const before = new Set(space.pending);
  await action();
  await delay(30);
  const end = Date.now() + 3000;
  while (Date.now() < end && [...space.pending].some((r) => !before.has(r))) await delay(20);
  await space.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
  await within(3000, space.page.evaluate(waitForQuiet, [60, 1000] as [number, number]), FROZEN).catch(() => {});
  if (space.downloading.size > 0) await Promise.race([Promise.all(space.downloading), delay(10_000)]);
}

function need(step: Step, field: "ref" | "value"): string {
  const given = step[field];
  if (given === undefined) throw new Error(`"${field}" is missing`);
  return given;
}

async function waitForText(space: Space, text: string): Promise<void> {
  let hidden = false;
  for (const end = Date.now() + config.waitTextMs; Date.now() < end; await delay(150)) {
    const found = await Promise.all(space.page.frames().map((f) => within(3000, f.getByText(text).evaluateAll(canRead), FROZEN).catch(() => "absent")));
    if (found.includes("readable")) return;
    hidden = found.includes("hidden");
  }
  throw new Error(`"${text}" ${hidden ? "is in the page but hidden, or behind the open dialog, after" : "did not appear in"} ${config.waitTextMs / 1000} s`);
}

async function leave(space: Space, go: () => Promise<unknown>): Promise<void> {
  const before = space.staysAsked;
  const stays = () => space.staysAsked > before;
  let over = false;
  const gone = go()
    .catch((error: Error) => {
      if (!stays()) throw error;
    })
    .finally(() => {
      over = true;
    });
  while (!over && !stays()) await Promise.race([gone, delay(50)]);
  if (!stays()) await gone;
}

async function perform(space: Space, step: Step, folder: string): Promise<void> {
  const { page } = space;
  switch (step.do) {
    case "open": {
      const url = new URL(need(step, "value"));
      if (!/^https?:$/.test(url.protocol) && url.href !== "about:blank") throw new Error("only http and https addresses can be opened");
      return settle(space, () => leave(space, () => page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30_000 })));
    }
    case "click": {
      const ref = need(step, "ref");
      return settle(space, async () => {
        const result = await within(ANSWER_LIMIT, frameOf(space, ref).evaluate(clickRef, ref), FROZEN).catch((error: Error) => {
          // The click itself can replace the page before it answers.
          if (/navigat|destroyed|detached/i.test(error.message)) return "ok";
          throw error;
        });
        expectOk(result);
      });
    }
    case "real_click": {
      const target = await element(space, need(step, "ref"));
      return settle(space, () => leave(space, () => target.click({ timeout: 4000 })));
    }
    case "hover": {
      const target = await element(space, need(step, "ref"));
      return settle(space, () => target.hover({ timeout: 4000 }));
    }
    case "fill": {
      const ref = need(step, "ref");
      return settle(space, async () => expectOk(await within(ANSWER_LIMIT, frameOf(space, ref).evaluate(fillRef, [ref, need(step, "value")] as [string, string]), FROZEN)));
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
      const files = need(step, "value").split("|").map((file) => resolve(folder, file.trim()));
      if (await within(ANSWER_LIMIT, target.evaluate((e) => e instanceof HTMLInputElement && e.type === "file"), FROZEN)) return settle(space, () => target.setInputFiles(files));
      return settle(space, async () => {
        const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 4000 }), target.click({ timeout: 4000 })]);
        await chooser.setFiles(files);
      });
    }
    case "wait_text":
      return waitForText(space, need(step, "value"));
    case "scroll":
      return settle(space, async () => {
        // The wheel moves what is under the mouse, which starts in the corner, often over a menu.
        const { width, height } = page.viewportSize()!;
        if (step.ref) await (await element(space, step.ref)).hover({ timeout: 4000 });
        else if (!space.hovering) await page.mouse.move(width / 2, height / 2);
        await page.mouse.wheel(0, Number(step.value ?? 600));
      });
    case "back":
      return settle(space, () => leave(space, () => page.goBack({ waitUntil: "domcontentloaded" })));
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
    case "refuse_next":
      space.answers.push({ refuse: true });
      return;
    case "answer_next":
      space.answers.push({ text: need(step, "value") });
      return;
  }
}

async function tellStep(space: Space, step: Step): Promise<void> {
  switch (step.do) {
    case "refuse_next":
    case "answer_next":
      return;
    case "open":
      return space.did({ do: "open", detail: URL.canParse(step.value ?? "") ? new URL(step.value!).pathname : "" });
    case "press":
      return space.did({ do: "press", detail: NAMED_KEY.test(step.value ?? "") ? step.value : "" });
    case "size":
      return space.did({ do: "size", detail: step.value });
  }
  const frame = step.ref === undefined ? undefined : space.page.frames()[Number(step.ref.split(":")[0])];
  const found = await (frame && within(LOCATE_LIMIT, frame.evaluate(locateRef, [step.ref!, step.do === "click"] as [string, boolean]), FROZEN).catch(() => undefined));
  const seen = found && frame === space.page.mainFrame() && found.x >= 0 && found.x <= 1 && found.y >= 0 && found.y <= 1;
  space.did({ do: step.do === "real_click" ? "click" : step.do, detail: found?.name, ...(seen ? { x: found.x, y: found.y } : {}) });
}

function stopIfTaken(space: Space): void {
  if (space.underUserControl) throw new Error("the user has taken control, wait and read the page again");
}

export async function act(space: Space, steps: Step[], folder: string): Promise<string> {
  space.answers.length = 0;
  for (const [i, step] of steps.entries()) {
    try {
      stopIfTaken(space);
      await tellStep(space, step);
      stopIfTaken(space);
      await perform(space, step, folder);
      space.hovering = step.do === "hover" || (step.do === "scroll" && (space.hovering || step.ref !== undefined));
    } catch (error) {
      const why = (error as Error).message.split("\n")[0];
      throw new Error(`Step ${i + 1} (${step.do}) failed: ${why}. ${i} step(s) before it were done.\n\n${await read(space).catch((e: Error) => e.message.split("\n")[0])}`);
    }
  }
  await waitForStable(space);
  const unused = space.answers.length;
  if (unused > 0) space.notes.push(`${unused} refuse_next or answer_next not used yet: kept until the next act, in case the page asks late`);
  return read(space);
}
