import { createServer, type IncomingMessage } from "node:http";
import { Pool } from "./browser/pool.ts";
import { config } from "./common/config.ts";
import { localToken, sameToken } from "./common/token.ts";
import { McpSessions } from "./mcp/sessions.ts";
import { textsFor } from "./view/texts.ts";
import { View } from "./view/view.ts";

const BODY_LIMIT = 100_000;
const token = localToken();
const pool = new Pool();
const sessions = new McpSessions(pool);
const view = new View(pool);
const hosts = [`localhost:${config.port}`, `127.0.0.1:${config.port}`];

async function readJson(req: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > BODY_LIMIT) throw new Error("too large");
  }
  return JSON.parse(text);
}

const cookieToken = (req: IncomingMessage) => /(?:^|;\s*)key=([0-9a-f]+)/.exec(req.headers.cookie ?? "")?.[1];

const server = createServer(async (req, res) => {
  const t = textsFor(req.headers["accept-language"]);
  try {
    const { host = "", origin } = req.headers;
    // Stops pages of other sites, including DNS rebinding.
    if (!hosts.includes(host) || (origin !== undefined && !hosts.includes(new URL(origin).host))) return void res.writeHead(403).end();
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (url.pathname === "/health") return void res.writeHead(200).end("ok");
    if (url.pathname === "/mcp") {
      if (!sameToken(req.headers.authorization?.replace(/^Bearer /, ""), token)) return void res.writeHead(401).end();
      return await sessions.handle(req, res);
    }
    if (url.pathname === "/enter" && sameToken(url.searchParams.get("key") ?? undefined, token)) {
      // Not a redirect: after a link opened by another app, Chrome leaves strict cookies out of it.
      res
        .writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "set-cookie": `key=${token}; HttpOnly; SameSite=Strict; Path=/`, "referrer-policy": "no-referrer" })
        .end('<!doctype html><script>location.replace("/")</script>');
      return;
    }
    if (!sameToken(cookieToken(req), token)) return void res.writeHead(401, { "content-type": "text/plain; charset=utf-8" }).end(t.openWith);
    await view.handle(req, res, url, () => readJson(req));
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: t.failed }));
  }
});

server.once("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EADDRINUSE") throw error;
  // Two sessions started together: the other server won.
  process.exit(0);
});
server.requestTimeout = 0;
server.listen(config.port, "127.0.0.1", () => console.log(new Date().toISOString(), "listening on", config.port));

const stop = () => void pool.shutdown().finally(() => process.exit(0));
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
process.on("unhandledRejection", (error) => console.error("unhandled", error));
