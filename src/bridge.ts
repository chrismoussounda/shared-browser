import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { localToken } from "./common/token.ts";
import { projectOf } from "./common/project.ts";
import { patientFetch } from "./common/patient-fetch.ts";
import { base, ensureServer } from "./ensure-server.ts";

const stdio = new StdioServerTransport();
let http: StreamableHTTPClientTransport;
let hello: JSONRPCMessage | undefined;
let greeted = false;
let replaying = false;
let reconnecting: Promise<void> | undefined;
let broken = false;

async function connect(): Promise<void> {
  await ensureServer();
  http = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    fetch: patientFetch,
    requestInit: { headers: { authorization: `Bearer ${localToken()}`, "x-project": encodeURIComponent(projectOf(process.cwd())), "x-folder": encodeURIComponent(process.cwd()) } },
  });
  http.onmessage = (message) => {
    if (hello && "id" in message && "id" in hello && message.id === hello.id && "result" in message) {
      http.setProtocolVersion((message.result as { protocolVersion: string }).protocolVersion);
      if (replaying) return;
    }
    void stdio.send(message);
  };
  http.onerror = (error) => console.error(error.message);
  await http.start();
}

function reconnect(): Promise<void> {
  broken = true;
  reconnecting ??= (async () => {
    await http.close().catch(() => {});
    await connect();
    if (hello && greeted) {
      replaying = true;
      await http.send(hello);
      await http.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    }
    broken = false;
  })().finally(() => {
    reconnecting = undefined;
  });
  return reconnecting;
}

/** Only these are safe to send again: anything else may already have clicked something. */
const neverArrived = (error: { code?: unknown }) => error.code === 404 || error.code === "ECONNREFUSED";

stdio.onmessage = async (message) => {
  if ("method" in message && message.method === "initialize") hello = message;
  try {
    if (broken) await reconnect();
    await http.send(message).catch(async (error) => {
      console.error(error.message);
      if (!neverArrived(error)) throw error;
      await reconnect();
      await http.send(message);
    });
    if (message === hello) greeted = true;
  } catch (error) {
    if ("method" in message && "id" in message)
      await stdio.send({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: `Shared browser unreachable: ${(error as Error).message}` } });
  }
};

async function close(): Promise<void> {
  await Promise.race([http.terminateSession().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
  process.exit(0);
}
process.stdin.once("end", close);
process.once("SIGINT", close);
process.once("SIGTERM", close);

await connect();
await stdio.start();
