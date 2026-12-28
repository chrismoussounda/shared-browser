import { appendFile } from "node:fs/promises";
import { paths } from "./config.ts";

export type JournalEvent = "space-opened" | "space-closed" | "login-forgotten" | "user-took-control" | "user-gave-back" | "sign-in-window";

/** Never pass typed text, page content or addresses here: the file is plain text. */
export async function record(event: JournalEvent, details: { project: string; space: string; session?: string; why?: string }): Promise<void> {
  await appendFile(paths.journal, JSON.stringify({ at: new Date().toISOString(), event, ...details }) + "\n");
}
