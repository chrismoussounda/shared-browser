import { join } from "node:path";

const env = process.env;

export const config = {
  port: Number(env.SHARED_BROWSER_PORT ?? 8951),
  dataDir: env.SHARED_BROWSER_DATA ?? join(env.LOCALAPPDATA ?? join(env.HOME ?? ".", ".local/share"), "shared-browser"),
  maxSpaces: Number(env.SHARED_BROWSER_MAX_SPACES ?? 8),
  minFreeMemoryMb: Number(env.SHARED_BROWSER_MIN_FREE_MB ?? 500),
  idleSpaceMs: Number(env.SHARED_BROWSER_IDLE_MS ?? 30 * 60_000),
  lostSessionMs: Number(env.SHARED_BROWSER_LOST_SESSION_MS ?? 30_000),
  userControlMs: Number(env.SHARED_BROWSER_USER_CONTROL_MS ?? 5 * 60_000),
  waitTextMs: Number(env.SHARED_BROWSER_WAIT_TEXT_MS ?? 15_000),
};

export const paths = {
  token: join(config.dataDir, "token"),
  masterKey: join(config.dataDir, "master.key"),
  logins: join(config.dataDir, "logins"),
  files: join(config.dataDir, "files"),
  journal: join(config.dataDir, "journal.jsonl"),
  log: join(config.dataDir, "server.log"),
};
