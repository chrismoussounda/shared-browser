import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserContext, Dialog, Download, Page, Request } from "playwright-core";
import { config, paths } from "../common/config.ts";
import { record } from "../common/journal.ts";
import { FROZEN, within } from "../common/within.ts";
import { saveLogin } from "../logins/login-store.ts";

export interface SpaceId {
  project: string;
  name: string;
  kept: boolean;
}

export interface Done {
  at: number;
  do: string;
  detail?: string;
  x?: number;
  y?: number;
}

const LOG_LIMIT = 200;
const DONE_LIMIT = 30;
const WORKING_MS = 30_000;
const SAVE_DELAY = 400;
const CLOSE_LIMIT = 10_000;

export const callOf = (request: Request) => `${request.method()} ${request.url().split("?")[0]}`;

/** Requests of a service worker have no frame: Playwright throws. */
function pageOf(request: Request): Page | undefined {
  try {
    return request.frame().page();
  } catch {
    return undefined;
  }
}

export type Answer = { refuse: true } | { text: string };

export class Space {
  readonly id: SpaceId;
  readonly owner: string;
  readonly context: BrowserContext;
  readonly logs: string[] = [];
  readonly files: string[] = [];
  readonly notes: string[] = [];
  readonly answers: Answer[] = [];
  readonly done: Done[] = [];
  readonly watchers = new Set<() => void>();
  staysAsked = 0;
  readonly pending = new Set<Request>();
  readonly endless = new Set<string>();
  hovering = false;
  readonly downloading = new Set<Promise<unknown>>();
  page!: Page;
  logCount = 0;
  private lastUsed = Date.now();
  private jobs = 0;
  private sessionJobs = 0;
  private sessionUntil = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private userUntil = 0;
  private saveTimer: NodeJS.Timeout | undefined;
  private saving: Promise<void> = Promise.resolve();
  private savedState = "";
  private closed = false;

  constructor(id: SpaceId, owner: string, context: BrowserContext) {
    this.id = id;
    this.owner = owner;
    this.context = context;
    context.setDefaultTimeout(10_000);
    context.on("page", (page) => this.adopt(page));
    context.on("request", (request) => {
      if (/^(xhr|fetch|document|script)$/.test(request.resourceType())) this.pending.add(request);
    });
    context.on("requestfinished", (request) => this.settled(request));
    context.on("requestfailed", (request) => {
      this.settled(request);
      const why = request.failure()?.errorText ?? "failed";
      if (why !== "net::ERR_ABORTED") this.log(`network ${request.method()} ${request.url()} ${why}`);
    });
    context.on("response", (response) => {
      if (response.status() >= 400) this.log(`network ${response.request().method()} ${response.url()} ${response.status()}`);
    });
    context.on("console", (message) => {
      if (/^(error|warning)$/.test(message.type())) this.log(`console ${message.type()} ${message.text()}`);
    });
    context.on("weberror", (error) => this.log(`page error ${error.error().message}`));
    context.on("dialog", (dialog) => void this.answer(dialog));
  }

  get idleMs(): number {
    return this.jobs > 0 || this.underUserControl ? 0 : Date.now() - this.lastUsed;
  }

  get underUserControl(): boolean {
    return this.userLeftMs > 0;
  }

  get userLeftMs(): number {
    return Math.max(0, this.userUntil - Date.now());
  }

  did(what: Omit<Done, "at">): void {
    this.done.push({ at: Date.now(), ...what });
    if (this.done.length > DONE_LIMIT) this.done.shift();
    for (const tell of this.watchers) tell();
  }

  setUserControl(on: boolean): void {
    const was = this.underUserControl;
    if (on) this.answers.length = 0;
    this.userUntil = on ? Date.now() + config.userControlMs : 0;
    if (was !== on) void record(on ? "user-took-control" : "user-gave-back", { project: this.id.project, space: this.id.name });
  }

  /** One job at a time: two calls of the same session must not mix their clicks. */
  run<T>(job: () => Promise<T>): Promise<T> {
    this.jobs++;
    const result = this.queue.then(job);
    this.queue = result.catch(() => {}).then(() => {
      this.jobs--;
      this.lastUsed = Date.now();
    });
    return result;
  }

  async runForSession<T>(job: () => Promise<T>): Promise<T> {
    this.sessionJobs++;
    try {
      return await this.run(job);
    } finally {
      this.sessionJobs--;
      this.sessionUntil = Date.now() + WORKING_MS;
    }
  }

  get sessionWorking(): boolean {
    return !this.underUserControl && (this.sessionJobs > 0 || Date.now() < this.sessionUntil);
  }

  async saveNow(): Promise<void> {
    if (!this.id.kept) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.saving = this.saving.catch(() => {}).then(async () => {
      const state = await within(CLOSE_LIMIT, this.context.storageState({ indexedDB: true }), FROZEN);
      const text = JSON.stringify(state);
      if (text === this.savedState) return;
      await saveLogin(this.id.project, this.id.name, state);
      this.savedState = text;
    });
    await this.saving;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.saveNow().catch((error) => console.error("login not saved", error));
    clearTimeout(this.saveTimer);
    await within(CLOSE_LIMIT, this.context.close(), "the space did not close").catch((error) => console.error(error));
  }

  private adopt(page: Page): void {
    this.page = page;
    page.on("close", () => {
      for (const request of this.pending) if (pageOf(request) === page) this.pending.delete(request);
      const last = this.context.pages().at(-1);
      if (this.page === page && last) this.page = last;
    });
    page.on("crash", () => void this.replace(page).catch((error) => this.log(`tab not replaced ${error.message}`)));
    page.on("download", (download) => {
      const saved = this.keepFile(download).catch((error) => this.log(`download failed ${error.message}`));
      this.downloading.add(saved);
      void saved.finally(() => this.downloading.delete(saved));
    });
  }

  private async replace(crashed: Page): Promise<void> {
    this.notes.push("The tab crashed, often for lack of memory: this is a new empty tab, open the address again");
    await this.context.newPage();
    await crashed.close().catch(() => {});
  }

  private async keepFile(download: Download): Promise<void> {
    const folder = join(paths.files, crypto.randomUUID().slice(0, 8));
    await mkdir(folder, { recursive: true });
    const file = join(folder, download.suggestedFilename().replace(/[^\p{L}\p{N}._ -]/gu, "_"));
    await download.saveAs(file);
    this.files.push(file);
  }

  private settled(request: Request): void {
    this.pending.delete(request);
    this.endless.delete(callOf(request));
    // A site can replace its refresh token on any call, so save soon after each one.
    if (this.id.kept && !this.closed) this.saveTimer ??= setTimeout(() => void this.saveNow().catch((error) => console.error("login not saved", error)), SAVE_DELAY);
  }

  private async answer(dialog: Dialog): Promise<void> {
    const type = dialog.type();
    const mine = (dialog.page() ?? this.page) === this.page;
    const fitting = this.answers.findIndex((a) => mine && ("text" in a ? type === "prompt" : type !== "alert"));
    const answer = fitting < 0 ? undefined : this.answers.splice(fitting, 1)[0];
    const refused = answer !== undefined && "refuse" in answer;
    const typed = answer && "text" in answer ? answer.text : undefined;
    const said = refused ? "was refused" : typed === undefined ? "was accepted" : `was answered "${typed.slice(0, 200)}"`;
    if (type !== "beforeunload") this.notes.push(`${type} "${dialog.message().slice(0, 200)}" ${said}`);
    else this.notes.push(`The page asked to confirm leaving it: ${refused ? "refused, it stays open" : "accepted, unsaved input is lost"}`);
    if (refused && type === "beforeunload") this.staysAsked++;
    await (refused ? dialog.dismiss() : dialog.accept(typed ?? dialog.defaultValue())).catch(() => {});
  }

  private log(line: string): void {
    this.logCount++;
    this.logs.push(line.slice(0, 500));
    if (this.logs.length > LOG_LIMIT) this.logs.shift();
  }
}
