import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserContext } from "playwright-core";
import { paths } from "../common/config.ts";
import { seal, unseal } from "./vault.ts";

export type LoginState = Awaited<ReturnType<BrowserContext["storageState"]>>;

const fileOf = (project: string, space: string) =>
  join(paths.logins, createHash("sha256").update(`${project}\0${space}`).digest("hex").slice(0, 32));

export async function loadLogin(project: string, space: string): Promise<LoginState | undefined> {
  let data: Buffer;
  try {
    data = await readFile(fileOf(project, space));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return JSON.parse(await unseal(data)) as LoginState;
}

export async function saveLogin(project: string, space: string, state: LoginState): Promise<void> {
  const file = fileOf(project, space);
  await mkdir(paths.logins, { recursive: true });
  // Many sites accept a refresh token once: a half-written file would lose the login.
  await writeFile(`${file}.new`, await seal(JSON.stringify(state)));
  await rename(`${file}.new`, file);
}

export async function forgetLogin(project: string, space: string): Promise<void> {
  const file = fileOf(project, space);
  // A server killed while saving leaves the second one.
  await Promise.all([file, `${file}.new`].map((path) => rm(path, { force: true })));
}
