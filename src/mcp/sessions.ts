import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Pool } from "../browser/pool.ts";
import { config } from "../common/config.ts";
import { createMcpServer } from "./tools.ts";

interface Live {
  transport: StreamableHTTPServerTransport;
  streams: number;
  lost?: NodeJS.Timeout;
}

export class McpSessions {
  private readonly pool: Pool;
  private readonly live = new Map<string, Live>();

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const id = req.headers["mcp-session-id"] as string | undefined;
    let session = id ? this.live.get(id) : undefined;
    if (id && !session) {
      res.writeHead(404).end();
      return;
    }
    if (!session) {
      const header = (name: string) => decodeURIComponent(String(req.headers[name] ?? ""));
      const project = header("x-project") || "unknown";
      session = await this.start(project, header("x-folder") || project);
    }
    if (req.method === "GET") this.watch(session, res);
    await session.transport.handleRequest(req, res);
  }

  private async start(project: string, folder: string): Promise<Live> {
    const id = randomUUID();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => id, enableJsonResponse: true });
    const session: Live = { transport, streams: 0 };
    this.live.set(id, session);
    transport.onclose = () => {
      clearTimeout(session.lost);
      this.live.delete(id);
      void this.pool.closeOwnedBy(id).catch((error) => console.error(error));
    };
    await createMcpServer(this.pool, { id, project, folder }).connect(transport);
    this.expectReturn(session);
    return session;
  }

  /** The bridge keeps one stream open; when it is killed, nothing else tells us that the session is over. */
  private watch(session: Live, res: ServerResponse): void {
    session.streams++;
    clearTimeout(session.lost);
    res.once("close", () => {
      if (--session.streams === 0) this.expectReturn(session);
    });
  }

  private expectReturn(session: Live): void {
    clearTimeout(session.lost);
    session.lost = setTimeout(() => void session.transport.close(), config.lostSessionMs).unref();
  }
}
