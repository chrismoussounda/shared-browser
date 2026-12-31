import type { IncomingMessage, ServerResponse } from "node:http";
import { basename } from "node:path";
import type { CDPSession, Page } from "playwright-core";
import { z } from "zod";
import type { Pool } from "../browser/pool.ts";
import type { Space } from "../browser/space.ts";
import { signInByHand } from "./sign-in-window.ts";
import { type Texts, textsFor } from "./texts.ts";
import { PAGE_HEADERS, pageFile, viewPage } from "./page.ts";
import { stepText } from "./step-text.ts";
import { Thumbnails } from "./thumbnails.ts";

const inputSchema = z.object({
  space: z.string(),
  do: z.enum(["take", "give", "click", "wheel", "text", "key", "open", "back", "window", "size"]),
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
  value: z.union([z.string().max(2000), z.number()]).optional(),
  width: z.number().int().min(240).max(2560).optional(),
  height: z.number().int().min(240).max(2560).optional(),
});

const idOf = (s: Space) => Buffer.from(`${s.id.project}\0${s.id.name}`).toString("base64url");

export class View {
  private readonly pool: Pool;
  private readonly thumbnails = new Thumbnails();

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async handle(req: IncomingMessage, res: ServerResponse, url: URL, body: () => Promise<unknown>): Promise<void> {
    const t = textsFor(req.headers["accept-language"]);
    const json = (value: unknown, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname === "/") {
      res.writeHead(200, PAGE_HEADERS).end(viewPage(t));
      return;
    }
    const file = pageFile(url.pathname);
    if (file) return void res.writeHead(200, { "content-type": file.type, "cache-control": "no-cache" }).end(file.content);
    if (url.pathname === "/spaces") return void json((await this.pool.list()).map((space) => this.describe(space)));
    if (url.pathname === "/thumbnail") {
      const space = await this.find(url.searchParams.get("space"));
      const picture = space && (await this.thumbnails.of(space));
      return void (picture ? res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store" }).end(picture) : res.writeHead(404).end());
    }
    if (url.pathname === "/stream") {
      const space = await this.find(url.searchParams.get("space"));
      return space ? this.stream(space, res, url.searchParams.has("steps") ? t.lang : undefined) : void json({ error: "closed" }, 404);
    }
    if (url.pathname === "/input" && req.method === "POST") {
      const input = inputSchema.parse(await body());
      const space = await this.find(input.space);
      if (!space) return void json({ error: "closed" }, 404);
      const error = await this.input(space, input, t);
      return void json(error ? { error } : { ok: true }, error ? 409 : 200);
    }
    res.writeHead(404).end();
  }

  private describe(space: Space) {
    return {
      id: idOf(space),
      project: basename(space.id.project),
      name: space.id.name,
      kept: space.id.kept,
      yours: space.underUserControl,
      leftMs: space.userLeftMs,
      working: space.sessionWorking,
      url: space.page.url(),
      ...space.page.viewportSize(),
    };
  }

  private async find(id: string | null): Promise<Space | undefined> {
    return (await this.pool.list()).find((s) => idOf(s) === id);
  }

  private async input(space: Space, input: z.infer<typeof inputSchema>, t: Texts): Promise<string | undefined> {
    if (input.do === "take" || input.do === "give") {
      space.setUserControl(input.do === "take");
      return;
    }
    if (!space.underUserControl) return t.takeFirst;
    if (input.do === "size" && !(input.width && input.height)) return t.sizeMissing;
    space.setUserControl(true);
    if (input.do === "window") {
      // Lasts as long as the user needs: the page must stay usable meanwhile.
      void signInByHand(space).catch((error) => console.error("sign-in window", error));
      return;
    }
    const { page } = space;
    const at = async () => {
      const size = page.viewportSize()!;
      return [input.x! * size.width, input.y! * size.height] as const;
    };
    await space.run(async () => {
      switch (input.do) {
        case "click": return page.mouse.click(...(await at()));
        case "wheel":
          await page.mouse.move(...(await at()));
          return page.mouse.wheel(0, Number(input.value));
        case "text": return page.keyboard.insertText(String(input.value));
        case "key": return page.keyboard.press(String(input.value));
        case "size": {
          const size = { width: input.width!, height: input.height! };
          await page.setViewportSize(size);
          space.notes.push(`the user set the page to ${size.width}x${size.height}`);
          return;
        }
        case "back": return void (await page.goBack({ waitUntil: "commit" }));
        case "open": {
          const url = new URL(String(input.value));
          if (!/^https?:$/.test(url.protocol)) throw new Error("http(s) only");
          return void (await page.goto(url.href, { waitUntil: "commit" }));
        }
      }
    });
  }

  private async stream(space: Space, res: ServerResponse, stepsIn?: string): Promise<void> {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    let page: Page | undefined;
    let cdp: CDPSession | undefined;
    let over = false;
    res.on("error", () => {});
    const tellSteps = () => {
      const steps = space.done.map((step) => ({ at: step.at, text: stepText(step, stepsIn!), x: step.x, y: step.y }));
      if (!res.writableEnded) res.write(`event: steps\ndata: ${JSON.stringify(steps)}\n\n`);
    };
    if (stepsIn) {
      tellSteps();
      space.watchers.add(tellSteps);
    }
    const follow = async () => {
      if (over || page === space.page) return;
      page = space.page;
      await cdp?.detach().catch(() => {});
      cdp = await space.context.newCDPSession(page);
      const current = cdp;
      current.on("Page.screencastFrame", ({ data, sessionId }) => {
        const ready = res.write(`data: ${data}\n\n`);
        const next = () => void current.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
        // A slow phone must not pile up pictures in memory.
        if (ready) next();
        else res.once("drain", next);
      });
      await current.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 1280 });
    };
    const timer = setInterval(() => void follow().catch(() => res.end()), 500);
    res.once("close", () => {
      over = true;
      space.watchers.delete(tellSteps);
      clearInterval(timer);
      void cdp?.detach().catch(() => {});
    });
    space.context.once("close", () => res.end());
    await follow();
  }
}
