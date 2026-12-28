import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { config, paths } from "./config.ts";

/** Secret of the local port: a web page or another Windows user cannot read it. */
export function localToken(): string {
  mkdirSync(config.dataDir, { recursive: true });
  try {
    writeFileSync(paths.token, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return readFileSync(paths.token, "utf8");
}

export function sameToken(given: string | undefined, expected: string): boolean {
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
