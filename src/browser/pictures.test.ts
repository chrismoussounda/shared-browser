import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { call, open, session, site } from "../testing/harness.ts";

/** Size of a saved picture, and the main colour at the given heights, in the middle of its width. */
async function look(s: Client, file: string, heights: number[]): Promise<{ height: number; colours: string[] }> {
  const source = `data:image/jpeg;base64,${readFileSync(file).toString("base64")}`;
  const code = `async () => { const i = new Image(); i.src = ${JSON.stringify(source)}; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const x = c.getContext("2d"); x.drawImage(i, 0, 0);
    return { height: i.height, colours: ${JSON.stringify(heights)}.map((y) => { const [r, g, b] = x.getImageData(i.width / 2, y, 1, 1).data; return r > 200 && g > 200 && b > 200 ? "white" : r > 200 && g < 60 && b < 60 ? "red" : b > 200 && r < 60 && g < 60 ? "blue" : [r, g, b].join() }) } }`;
  return JSON.parse(await call(s, "evaluate", { code }));
}

const paths = (answer: string) => answer.match(/[A-Z]:\\[^\n]*?\.jpg/g)!;

test("a bar held at the bottom of the screen is pictured at the end of the page, then put back", async () => {
  const s = await session();
  await call(s, "act", { steps: [{ do: "size", value: "390x844" }, open("/bars")] });
  const [file] = paths(await call(s, "screenshot", { full_page: true, save: true }));
  assert.deepEqual(await look(s, file, [815, 1000, 1770]), { height: 1800, colours: ["white", "white", "red"] });
  assert.equal(await call(s, "evaluate", { code: "document.querySelector('nav').getBoundingClientRect().bottom" }), "844");
  await s.close();
});

test("a page that scrolls inside a block is pictured whole, in readable parts", async () => {
  const s = await session();
  await call(s, "act", { steps: [open("/shell")] });
  const files = paths(await call(s, "screenshot", { full_page: true, save: true }));
  assert.equal(files.length, 3);
  assert.deepEqual(await look(s, files[2], [500, 950]), { height: 1000, colours: ["white", "blue"] });
  assert.equal(await call(s, "evaluate", { code: "innerHeight" }), "800");
  await call(s, "act", { steps: [open("/box")] });
  const box = await call(s, "screenshot", { full_page: true, save: true });
  assert.match(box, /4400 px of content are not pictured/);
  assert.equal(paths(box).length, 1);
  const toured = await call(s, "tour", { urls: [`${site}/shell`], sizes: ["390x844"] });
  assert.equal(paths(toured).length, 3);
  await s.close();
});
