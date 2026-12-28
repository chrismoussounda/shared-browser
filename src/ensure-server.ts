import { spawn } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { config, paths } from "./common/config.ts";

export const base = `http://127.0.0.1:${config.port}`;

const isUp = () => fetch(`${base}/health`).then((r) => r.ok, () => false);

const detached = (file: string, stdio: "ignore" | ["ignore", number, number]) =>
  spawn(process.execPath, [join(import.meta.dirname, file)], { cwd: config.dataDir, detached: true, windowsHide: true, stdio }).unref();

export async function ensureServer(): Promise<void> {
  if (await isUp()) return;
  mkdirSync(config.dataDir, { recursive: true });
  detached("ensure-server.ts", "ignore");
  for (let i = 0; i < 80; i++) {
    await delay(150);
    if (await isUp()) return;
  }
  throw new Error(`The shared browser did not start, see ${paths.log}`);
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  // Started through this short-lived process so that closing the session that
  // needed it first does not take the shared server down with its process tree.
  const log = openSync(paths.log, "a");
  detached("server.ts", ["ignore", log, log]);
}
