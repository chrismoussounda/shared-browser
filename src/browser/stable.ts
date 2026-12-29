import type { Request } from "playwright-core";
import { FROZEN, within } from "../common/within.ts";
import { waitForAnimations, waitForQuiet } from "./page-script.ts";
import { callOf, type Space } from "./space.ts";

const LIMIT = 5000;
const QUIET = 120;

export const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Waits until nothing loads, changes or fades in any more. A page that never rests is read after 5 s. */
export async function waitForStable(space: Space): Promise<void> {
  const { page } = space;
  const end = Date.now() + LIMIT;
  const left = () => Math.max(end - Date.now(), 1);
  const seen = new Map<Request, number>();
  const awaited = () => {
    const requests = [...space.pending].filter((r) => !space.endless.has(callOf(r)));
    for (const request of requests) if (!seen.has(request)) seen.set(request, Date.now());
    return requests;
  };
  awaited();
  await page.waitForLoadState("load", { timeout: 3000 }).catch(() => {});
  let again: boolean;
  do {
    while (awaited().length > 0 && Date.now() < end) await delay(20);
    // Fails at once when the page is replaced meanwhile: the new one must settle too.
    const outcome = await within(Math.min(left(), 3000), page.evaluate(waitForQuiet, [QUIET, 1000] as [number, number]).then(() => page.evaluate(waitForAnimations, 1500)), FROZEN).then(() => "rested", (error: Error) => (error.message === FROZEN ? "frozen" : "replaced"));
    if (outcome === "replaced") await delay(50);
    again = awaited().length > 0 || outcome === "replaced";
  } while (again && Date.now() < end && page === space.page && !page.isClosed());
  // Long polls would cost the whole limit on every call.
  for (const request of awaited()) if (Date.now() - seen.get(request)! > LIMIT * 0.8) space.endless.add(callOf(request));
}

export function stillLoading(space: Space): string[] {
  if (space.pending.size === 0) return [];
  const names = [...new Set([...space.pending].map(callOf))];
  return [`Still loading, the page may change: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`];
}
