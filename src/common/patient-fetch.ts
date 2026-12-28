import { request } from "node:http";
import { Readable } from "node:stream";

/** Node's own fetch gives up after 5 minutes without an answer: a long tour needs more. For the local server only. */
export function patientFetch(url: string | URL, init: RequestInit = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: init.method, headers: Object.fromEntries(new Headers(init.headers)), signal: init.signal ?? undefined }, (res) => {
      const status = res.statusCode!;
      const empty = status === 204 || status === 304;
      if (empty) res.resume();
      const headers = Object.entries(res.headers).map(([name, value]) => [name, String(value)] as [string, string]);
      resolve(new Response(empty ? null : (Readable.toWeb(res) as ReadableStream), { status, headers }));
    });
    req.on("error", reject);
    req.end(init.body as string | undefined);
  });
}
