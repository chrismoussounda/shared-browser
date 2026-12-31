import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../common/config.ts";
import type { Texts } from "./texts.ts";

const FOLDER = join(import.meta.dirname, "page");

const FILES: Record<string, string> = {
  "/style.css": "text/css; charset=utf-8",
  "/main.js": "text/javascript; charset=utf-8",
  "/icon.svg": "image/svg+xml",
  "/fonts/barlow-semi-condensed-latin-500-normal.woff2": "font/woff2",
  "/fonts/barlow-semi-condensed-latin-600-normal.woff2": "font/woff2",
};

export const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
};

export function pageFile(path: string): { type: string; content: Buffer } | undefined {
  const type = Object.hasOwn(FILES, path) ? FILES[path] : undefined;
  return type ? { type, content: readFileSync(join(FOLDER, path)) } : undefined;
}

export function viewPage(texts: Texts): string {
  const values: Record<string, string> = { ...texts, settings: JSON.stringify({ texts, screens: config.maxSpaces }) };
  return readFileSync(join(FOLDER, "index.html"), "utf8").replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key]);
}
