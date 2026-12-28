import { freemem } from "node:os";
import { chromium, type Browser } from "playwright-core";
import { config } from "../common/config.ts";
import { record } from "../common/journal.ts";
import { forgetLogin, loadLogin, type LoginState } from "../logins/login-store.ts";
import { Space, type SpaceId } from "./space.ts";

const keyOf = (id: Pick<SpaceId, "project" | "name">) => `${id.project}\0${id.name}`;

/** Refusals written for the agent that reads them. */
export class PoolError extends Error {}

export class Pool {
  private browser: Promise<Browser> | undefined;
  private readonly stopping = new Set<Promise<void>>();
  private readonly spaces = new Map<string, Promise<Space>>();
  private readonly closing = new Map<string, Promise<void>>();
  private readonly endedOwners = new Set<string>();
  private readonly timer = setInterval(() => void this.closeIdle(), 60_000).unref();

  async open(id: SpaceId, owner: string): Promise<Space> {
    const key = keyOf(id);
    await this.closing.get(key);
    if (this.endedOwners.has(owner)) throw new PoolError("This session has ended.");
    let opening = this.spaces.get(key);
    if (!opening) {
      opening = this.create(id, owner);
      this.spaces.set(key, opening);
      opening.catch(() => {
        this.spaces.delete(key);
        this.stopIfUnused();
      });
    }
    const space = await opening;
    if (space.owner !== owner)
      throw new PoolError(`Space "${id.name}" is in use by another session. Use another name and another test account: one login opened twice can be signed out everywhere.`);
    return space;
  }

  async list(): Promise<Space[]> {
    const all = await Promise.allSettled(this.spaces.values());
    return all.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  }

  async close(space: Space, why: string): Promise<void> {
    const key = keyOf(space.id);
    const registered = this.spaces.get(key);
    const current = await registered?.catch(() => undefined);
    // The name may already belong to a newer space.
    if (current !== space || this.spaces.get(key) !== registered) return this.closing.get(key);
    this.spaces.delete(key);
    const done = space.close().finally(() => this.closing.delete(key));
    this.closing.set(key, done);
    void record("space-closed", { project: space.id.project, space: space.id.name, session: space.owner, why });
    await done.finally(() => this.stopIfUnused());
  }

  async forget(id: Pick<SpaceId, "project" | "name">): Promise<void> {
    // A space that is closing writes its login one last time.
    await this.closing.get(keyOf(id));
    await forgetLogin(id.project, id.name);
  }

  async closeOwnedBy(owner: string): Promise<void> {
    this.endedOwners.add(owner);
    await Promise.all((await this.list()).filter((s) => s.owner === owner).map((s) => this.close(s, "session ended")));
  }

  async shutdown(): Promise<void> {
    clearInterval(this.timer);
    await Promise.all((await this.list()).map((s) => this.close(s, "server stopped")));
    await Promise.all(this.closing.values());
    this.stopIfUnused();
    await Promise.all(this.stopping);
  }

  private async create(id: SpaceId, owner: string): Promise<Space> {
    await this.makeRoom();
    let state: LoginState | undefined;
    if (id.kept) state = await loadLogin(id.project, id.name);
    const browser = await this.launch();
    const context = await browser.newContext({ storageState: state, acceptDownloads: true, viewport: { width: 1280, height: 800 } });
    const space = new Space(id, owner, context);
    await context.newPage();
    void record("space-opened", { project: id.project, space: id.name, session: owner });
    return space;
  }

  private async makeRoom(): Promise<void> {
    const freeMb = freemem() / 1024 / 1024;
    const full = this.spaces.size >= config.maxSpaces;
    if (!full && freeMb >= config.minFreeMemoryMb) return;
    const idle = (await this.listReady()).filter((s) => s.idleMs > 2 * 60_000).sort((a, b) => b.idleMs - a.idleMs)[0];
    if (idle) return this.close(idle, full ? "too many spaces" : "low memory");
    if (full) throw new PoolError(`All ${config.maxSpaces} spaces are in use. Close one with close_space or try again later.`);
    throw new PoolError(`This PC has only ${Math.round(freeMb)} MB of free memory. Try again later.`);
  }

  /** Unlike list(), does not wait for a space that is itself waiting for room. */
  private async listReady(): Promise<Space[]> {
    const pending = Symbol("pending");
    const all = await Promise.all([...this.spaces.values()].map((s) => Promise.race([s, Promise.resolve(pending)]).catch(() => pending)));
    return all.filter((s): s is Space => s !== pending);
  }

  private async closeIdle(): Promise<void> {
    for (const space of await this.listReady())
      if (space.idleMs > config.idleSpaceMs) await this.close(space, "idle").catch((error) => console.error(error));
  }

  private launch(): Promise<Browser> {
    if (this.browser) return this.browser;
    const launched = chromium.launch({ channel: "chrome", headless: true });
    this.browser = launched;
    // A Chrome that ends late must not take away the spaces of the one that replaced it.
    const ended = () => {
      if (this.browser !== launched) return;
      this.browser = undefined;
      this.spaces.clear();
    };
    launched.then((browser) => browser.on("disconnected", ended), () => {
      if (this.browser === launched) this.browser = undefined;
    });
    return launched;
  }

  /** Not awaited by the caller: Chrome can take many seconds to end when the PC is short of memory. */
  private stopIfUnused(): void {
    if (!this.browser || this.spaces.size > 0 || this.closing.size > 0) return;
    const stopped = this.browser.then((browser) => browser.close()).catch((error) => console.error("Chrome not stopped", error));
    this.browser = undefined;
    this.stopping.add(stopped);
    void stopped.finally(() => this.stopping.delete(stopped));
  }
}
