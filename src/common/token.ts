import { randomBytes, timingSafeEqual } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { config, paths } from "./config.ts";

/** Secret of the local port: a web page or another Windows user cannot read it. */
export function localToken(): string {
  mkdirSync(config.dataDir, { recursive: true });
  const known = readToken();
  if (known) return known;
  // Linked once complete: another process never reads a half-written token.
  const draft = `${paths.token}.${process.pid}`;
  writeFileSync(draft, randomBytes(32).toString("hex"), { mode: 0o600 });
  try {
    linkSync(draft, paths.token);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    rmSync(draft, { force: true });
  }
  const token = readToken();
  if (!token) throw new Error(`No usable token in ${paths.token}`);
  return token;
}

function readToken(): string | undefined {
  let text: string;
  try {
    text = readFileSync(paths.token, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (/^[0-9a-f]{64}$/.test(text)) return text;
  rmSync(paths.token, { force: true });
  return undefined;
}

export function sameToken(given: string | undefined, expected: string): boolean {
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(expected);
  return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}
