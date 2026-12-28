import { spawn } from "node:child_process";
import { localToken } from "./common/token.ts";
import { base, ensureServer } from "./ensure-server.ts";

await ensureServer();
spawn("rundll32", ["url.dll,FileProtocolHandler", `${base}/enter?key=${localToken()}`], { detached: true, stdio: "ignore" }).unref();
