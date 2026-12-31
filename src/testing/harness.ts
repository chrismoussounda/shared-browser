import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = join(import.meta.dirname, "..");

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  return port;
}

export const data = mkdtempSync(join(tmpdir(), "shared-browser-test-"));
const port = await freePort();
const env = { ...process.env, SHARED_BROWSER_PORT: String(port), SHARED_BROWSER_DATA: data, SHARED_BROWSER_MAX_SPACES: "3", SHARED_BROWSER_MIN_FREE_MB: "150", SHARED_BROWSER_LOST_SESSION_MS: "1500", SHARED_BROWSER_WAIT_TEXT_MS: "7000" } as Record<string, string>;
export const base = `http://127.0.0.1:${port}`;
const clients: Client[] = [];
let server: ChildProcess;
export let site = "";
let last = 0;
let valid = 0;

const web = createServer((req, res) => {
  const url = new URL(req.url!, "http://x");
  const html = (body: string, cookie?: string) => res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...(cookie ? { "set-cookie": cookie } : {}) }).end(body);
  const token = /refresh=(\d+)/.exec(req.headers.cookie ?? "")?.[1];
  if (url.pathname === "/login") return html("<h1>Signed in</h1>", `refresh=${(valid = ++last)}; Path=/; HttpOnly; Max-Age=9999`);
  if (url.pathname === "/account") return token && Number(token) === valid ? html("<h1>My account</h1>", `refresh=${(valid = ++last)}; Path=/; HttpOnly; Max-Age=9999`) : html("<h1>Signed out</h1>");
  if (url.pathname === "/unsaved") return html("<h1>Draft</h1><input aria-label=Draft><a href='/'>Home</a><script>addEventListener('beforeunload', (e) => e.preventDefault())</script>");
  if (url.pathname === "/ask") return html(`<button onclick="alert('Careful');said.textContent=confirm('Delete?')?'deleted':'kept'">Delete</button><button onclick="said.textContent='name '+prompt('Name?','Bob')">Rename</button><button onclick="setTimeout(()=>{said.textContent=confirm('Late?')?'late yes':'late no'},7000)">Slow</button><p id="said"></p>`);
  if (url.pathname === "/long") return html(`<h1>Long</h1><div style="height:3000px"></div><p id="late" style="height:100px;width:100%;background:#fff"></p><script>new IntersectionObserver(([e]) => { if (e.isIntersecting) late.style.background = "#f00" }).observe(late)</script>`);
  if (url.pathname === "/fields") return html(`<div style="display:contents"><label>When <input type="date" value="2026-01-05"></label></div><label><input type="checkbox"> Terms</label><label>Photo <input type="file" onchange="picked.textContent=this.files[0].name"></label><p id="picked"></p><p>${"long ".repeat(200)}END</p>`);
  if (url.pathname === "/twice") return html(`<p hidden>Dashboard</p><p id="shown"></p><iframe srcdoc="<p>Pay here</p>"></iframe><script>setTimeout(() => { shown.textContent = "Dashboard" }, 300)</script>`);
  if (url.pathname === "/noisy") return html(`<script>for (let i = 0; i < 210; i++) console.error("noise " + i)</script>`);
  if (url.pathname === "/image") return html(`<img src="/slow.svg" style="opacity:0" onload="this.style.opacity=1">`);
  if (url.pathname === "/slow.svg") return void setTimeout(() => res.writeHead(200, { "content-type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'), 1200);
  if (url.pathname === "/frozen") return html("<h1>Frozen</h1><script>setTimeout(() => { for (;;); }, 300)</script>");
  if (url.pathname === "/wide") return html("<div style='width:900px'>Wide</div>");
  if (url.pathname === "/modal") return html("<button>Behind</button><p role=status>Card refused</p><dialog id=d><h2>Pay</h2><button>Confirm</button></dialog><script>d.showModal()</script>");
  if (url.pathname === "/fading") return html(`<style>@keyframes in { from { opacity: 0 } } li { animation: in .5s .4s backwards }</style><nav>To do</nav><ul id="list"></ul><section style="margin-top:2000px;opacity:0">Below the fold</section><div style="opacity:0;position:fixed;top:100px">Closed menu</div><div style="opacity:0;position:fixed;top:100%"><p>Closed drawer</p></div>
    <script>setTimeout(() => fetch("/slow").then((r) => r.text()).then((t) => fetch("/slow")).then(() => { list.innerHTML = "<li>Most viewed</li><li>Your week</li>" }), 50)</script>`);
  if (url.pathname === "/poll") return html(`<h1>Poll</h1><script>const poll = () => fetch("/never?" + Math.random()).then(poll); poll()</script>`);
  if (url.pathname === "/never") return;
  if (url.pathname === "/rows") return html(`<table><tr tabindex="0" onclick="picked.textContent='first row'"><td>Visit A</td><td>Confirmed</td></tr><tr style="cursor:pointer" aria-label="Open B" onclick="picked.textContent='second row'"><td>Visit B</td><td><button onclick="event.stopPropagation();picked.textContent='menu'">Menu B</button></td></tr></table>
    <button aria-label="Notifications">5 new</button><label style="cursor:pointer"><input type="checkbox"> Rules</label><p id="picked"></p>`);
  if (url.pathname === "/bars") return html(`<body style="margin:0"><div style="height:1800px;background:#fff"></div><nav style="position:fixed;bottom:0;left:0;right:0;height:60px;background:#f00"></nav>`);
  if (url.pathname === "/shell") return html(`<body style="margin:0"><div style="display:flex;height:100vh"><aside style="width:100px;overflow-y:auto"><button>Menu</button><div style="height:3000px"></div></aside><main style="flex:1;overflow-y:auto"><div style="height:4900px"></div><div style="height:100px;background:#00f">End</div></main></div>`);
  if (url.pathname === "/panel") return html(`<div role="tabpanel" tabindex="0"><p>${"word ".repeat(300)}LAST</p></div><div tabindex="0"><p style="cursor:pointer">Row one</p><p style="cursor:pointer">Row two</p></div>`);
  if (url.pathname === "/box") return html(`<body style="margin:0"><main style="height:600px;overflow-y:auto"><div style="height:5000px">Rows</div></main>`);
  if (url.pathname === "/parts") return html(`<dialog id="d"><span style="display:contents">Saved</span><x-form></x-form></dialog><script>d.showModal(); document.querySelector("x-form").attachShadow({ mode: "open" }).innerHTML = "<p>Accepted</p>"</script>`);
  if (url.pathname === "/redirect") return html(`<script>setTimeout(() => { location.href = "/late" }, 60)</script>`);
  if (url.pathname === "/late") return html(`<p id="p"></p><script>setTimeout(() => { p.textContent = "Drawn later" }, 100)</script>`);
  if (url.pathname === "/stream") return html(`<p id="p"></p><script>fetch("/words").then(async (r) => { for await (const w of r.body.pipeThrough(new TextDecoderStream())) p.textContent += w; p.textContent += "END" })</script>`);
  if (url.pathname === "/words") {
    res.writeHead(200, { "content-type": "text/event-stream" }).write("one ");
    return void setTimeout(() => res.end("two "), 900);
  }
  if (url.pathname === "/photos") return html(`<button onclick="const i=document.createElement('input');i.type='file';i.multiple=true;i.onchange=()=>names.textContent=[...i.files].map(f=>f.name).join('+');i.click()">Add photos</button><p id="names"></p>`);
  if (url.pathname === "/slow") return void setTimeout(() => res.end("from the server"), 700);
  if (url.pathname === "/file.csv") return res.writeHead(200, { "content-disposition": "attachment; filename=file.csv" }).end("a,b");
  html(`<title>Form</title><h1>Form</h1><form action="/login"><label>Name <input name="name"></label><select aria-label="City"><option value="bzv">Brazzaville<option value="pnr">Pointe-Noire</select><input type="password" aria-label="Secret" value="hunter2"><button>Send</button></form>
    <button onclick="fetch('/slow').then(r=>r.text()).then(t=>answer.textContent=t)">Load</button><p id="answer">nothing yet</p>
    <button onclick="this.textContent=confirm('Sure?')?'yes':'no'">Ask</button><button onclick="fetch('/missing-page',{method:'PUT'});console.error('boom')">Break</button>
    <button onclick="this.textContent=event.isTrusted?'real':'script'">Trusted</button><a href="/file.csv">Get file</a><a href="/account" target="_blank">New tab</a>
    <button id="under">Under</button><div style="position:fixed;inset:auto 0 0 0;height:40px" id="cover"></div>`);
});

function startServer(): ChildProcess {
  return spawn(process.execPath, [join(root, "server.ts")], { env, stdio: ["ignore", "inherit", "inherit"] });
}

function stopListeningServer(): void {
  if (server.exitCode === null) return void server.kill();
  const line = execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" }).split("\n").find((l) => l.includes(`127.0.0.1:${port} `) && l.includes("LISTENING"));
  if (line) process.kill(Number(line.trim().split(/\s+/).at(-1)));
}

export async function restartServer(): Promise<void> {
  server.kill();
  await delay(700);
  server = startServer();
}

export async function session(project = data): Promise<Client> {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, "bridge.ts")], env, cwd: project, stderr: "ignore" }));
  clients.push(client);
  return client;
}

export async function endSessions(): Promise<void> {
  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})));
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { type: string; text?: string }[] };
  return (result.isError ? "ERROR " : "") + result.content.map((c) => c.text ?? c.type).join("\n");
}
export const open = (path: string) => ({ do: "open", value: site + path });
export const ref = (page: string, name: string) => page.split("\n").find((l) => l.startsWith("[") && l.includes(`"${name}"`))!.match(/^\[(.+?)\]/)![1];
const token = () => readFileSync(join(data, "token"), "utf8");
export const view = (path: string, init: RequestInit = {}) => fetch(base + path, { ...init, headers: { cookie: `key=${token()}`, "content-type": "application/json", ...init.headers } });

before(async () => {
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  site = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  server = startServer();
  for (let i = 0; i < 200 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await delay(100);
});

after(async () => {
  await endSessions();
  stopListeningServer();
  web.closeAllConnections();
  web.close();
  await delay(500);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
