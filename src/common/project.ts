import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export function projectOf(folder: string): string {
  const home = homedir().toLowerCase();
  for (let dir = resolve(folder); dir !== dirname(dir); dir = dirname(dir)) {
    if (dir.toLowerCase() === home) break;
    try {
      const main = /^gitdir: (.+)[\\/]\.git[\\/]worktrees[\\/]/.exec(readFileSync(join(dir, ".git"), "utf8"))?.[1];
      return (main ? resolve(dir, main) : dir).toLowerCase();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EISDIR") return dir.toLowerCase();
    }
  }
  return resolve(folder).toLowerCase();
}
