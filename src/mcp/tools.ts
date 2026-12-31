import { basename } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { act, read, stepSchema } from "../browser/actions.ts";
import { keepParts, takeFullPicture, takePicture, tour } from "../browser/pictures.ts";
import type { Pool } from "../browser/pool.ts";
import type { Space } from "../browser/space.ts";
import { waitForStable } from "../browser/stable.ts";
import { record } from "../common/journal.ts";
import { within } from "../common/within.ts";

export interface Session {
  id: string;
  project: string;
  folder: string;
}

const INSTRUCTIONS = `One Chrome shared by every Claude session on this PC. Each session works in its own private spaces.
- Without "space", you work in a throwaway space of your own.
- With a name, such as "tenant", the space keeps its login by itself, encrypted, for the next sessions of this project. Only one session at a time can use it: take another name and another test account if it is busy.
- Sign in with test or demo accounts only, never with a real personal account.
- tour takes pictures of many pages at phone and desktop size in one call.
- act runs several steps in one call and returns the page read again, so group the steps you already know (fill, fill, click). Refs come from the last read and change after each one.
- The user can watch and take control. While they do, act is refused: wait and try again.`;

const space = z.string().regex(/^[\w-]{1,40}$/).optional().describe("Name of a kept space; omit for a throwaway one");
const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] });

export function createMcpServer(pool: Pool, session: Session): McpServer {
  const server = new McpServer({ name: "shared-browser", version: "0.4.0" }, { instructions: INSTRUCTIONS });

  const inSpace = async (name: string | undefined, job: (s: Space) => Promise<CallToolResult>, changes = false): Promise<CallToolResult> => {
    try {
      const target = await pool.open({ project: session.project, name: name ?? `(${session.id.slice(0, 8)})`, kept: name !== undefined }, session.id);
      return await target.runForSession(async () => {
        if (changes && target.underUserControl) throw new Error("The user has taken control of this space. Wait, then try again.");
        return job(target);
      });
    } catch (error) {
      return { isError: true, ...text((error as Error).message.slice(0, READ_ERROR_LIMIT)) };
    }
  };

  server.registerTool(
    "act",
    {
      description: `Run one or several steps in order, then return the page read again.
Steps: open (value: address), click (ref), fill (ref, value: text, option of a list, or true/false for a checkbox), type (ref, value: key by key, for fields that react to typing), press (value: key such as Enter), real_click (ref, only when click has no effect), hover (ref), upload (ref of the file field or of the button that asks for a file, value: file path, absolute or from the folder of the session, several separated by |), wait_text (value), scroll (value: pixels, ref: something inside the block to scroll, else the middle of the screen or what was just hovered), back, tab (value: number or "new"), close_tab, size (value: 390x844), refuse_next (before the step that makes the page ask: refuses its next confirm, prompt or leave question), answer_next (value: text for its next prompt), both kept until the next act. Without these two, every question of the page is accepted.`,
      inputSchema: { space, steps: z.array(stepSchema).min(1).max(40) },
    },
    ({ space: name, steps }) => inSpace(name, async (s) => text(await act(s, steps, session.folder)), true),
  );

  server.registerTool(
    "read",
    { description: "Read the page: its text and the elements to act on, each with a ref.", inputSchema: { space, offset: z.number().int().min(0).optional() }, annotations: { readOnlyHint: true } },
    ({ space: name, offset }) => inSpace(name, async (s) => {
      s.did({ do: "read" });
      if (!offset) await waitForStable(s);
      return text(await read(s, offset));
    }),
  );

  server.registerTool(
    "screenshot",
    { description: "Picture of the page. A long full_page comes in several parts, top to bottom. With save, also writes it to files and returns their paths.", inputSchema: { space, full_page: z.boolean().optional(), save: z.boolean().optional() }, annotations: { readOnlyHint: true } },
    ({ space: name, full_page, save }) =>
      inSpace(name, async (s) => {
        s.did({ do: "screenshot" });
        const { parts, missing } = full_page ? await takeFullPicture(s) : { parts: [await takePicture(s)], missing: 0 };
        const result: CallToolResult = { content: parts.map((part) => ({ type: "image", mimeType: "image/jpeg", data: part.toString("base64") })) };
        if (missing > 0) result.content.push({ type: "text", text: `${missing} px of content are not pictured.` });
        if (save) result.content.push({ type: "text", text: (await keepParts(parts, basename(session.project), String(Date.now()))).join("\n") });
        return result;
      }),
  );

  server.registerTool(
    "tour",
    {
      description: "Full pictures of several pages in several sizes, saved to files, in one call. Tells which pages failed, moved, are wider than the screen or logged errors. Read the files you want to look at.",
      inputSchema: {
        space,
        urls: z.array(z.url({ protocol: /^https?$/ })).min(1).max(20),
        sizes: z.array(z.string().regex(/^\d{3,4}x\d{3,4}$/)).min(1).max(3).default(["390x844", "1280x800"]),
      },
    },
    ({ space: name, urls, sizes }) =>
      inSpace(name, async (s) => {
        s.did({ do: "tour", detail: String(urls.length) });
        const parsed = sizes.map((size) => size.split("x").map(Number)).map(([width, height]) => ({ width, height }));
        const folder = `${basename(session.project)}-tour-${Date.now()}`;
        return text((await tour(s, urls, parsed, folder)).join("\n"));
      }, true),
  );

  server.registerTool(
    "evaluate",
    { description: "Run JavaScript in the page and return its result as JSON. Give an expression, or a function such as () => document.title. Limited to 30 s.", inputSchema: { space, code: z.string() } },
    ({ space: name, code }) =>
      inSpace(name, async (s) => {
        s.did({ do: "evaluate" });
        const value = await within(EVALUATE_LIMIT, s.page.evaluate(async (source) => {
          const result = (0, eval)(`(${source})`);
          return typeof result === "function" ? await result() : await result;
        }, code), `no result after ${EVALUATE_LIMIT / 1000} s`);
        return text((JSON.stringify(value, null, 1) ?? "undefined").slice(0, 20_000));
      }, true),
  );

  server.registerTool(
    "logs",
    { description: "Console errors and warnings, page errors and failed network calls since the last time you asked.", inputSchema: { space } },
    ({ space: name }) => inSpace(name, async (s) => text(s.logs.splice(0).join("\n") || "Nothing new.")),
  );

  server.registerTool(
    "spaces",
    { description: "The open spaces of this project, and which are yours.", annotations: { readOnlyHint: true } },
    async () => {
      const rows = (await pool.list()).filter((s) => s.id.project === session.project);
      return text(rows.map((s) => `${s.id.name}: ${s.owner === session.id ? "yours" : "another session"}, ${s.id.kept ? "login kept" : "throwaway"}`).join("\n") || "None open.");
    },
  );

  server.registerTool(
    "close_space",
    { description: "Close a space of yours. forget_login also deletes the saved login of that name.", inputSchema: { space, forget_login: z.boolean().optional() } },
    async ({ space: name, forget_login }) => {
      const wanted = name ?? `(${session.id.slice(0, 8)})`;
      const found = (await pool.list()).find((s) => s.id.project === session.project && s.id.name === wanted);
      if (found && found.owner !== session.id) return { isError: true, ...text("This space belongs to another session.") };
      if (found) await pool.close(found, "asked by the session");
      if (forget_login && name) {
        await pool.forget({ project: session.project, name });
        void record("login-forgotten", { project: session.project, space: name, session: session.id });
      }
      return text(found ? "Closed." : "It was not open.");
    },
  );

  return server;
}

const READ_ERROR_LIMIT = 9000;
const EVALUATE_LIMIT = 30_000;
