import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const PORT = 8961;
const data = mkdtempSync(join(tmpdir(), "shared-browser-test-"));
const env = { ...process.env, SHARED_BROWSER_PORT: String(PORT), SHARED_BROWSER_DATA: data, SHARED_BROWSER_MAX_SPACES: "3", SHARED_BROWSER_MIN_FREE_MB: "150", SHARED_BROWSER_LOST_SESSION_MS: "1500" } as Record<string, string>;
const base = `http://127.0.0.1:${PORT}`;
const clients: Client[] = [];
let server: ChildProcess;
let site = "";

/** Each page load spends the refresh token and gives a new one. */
const web = createServer((req, res) => {
  const url = new URL(req.url!, "http://x");
  const html = (body: string, cookie?: string) => res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...(cookie ? { "set-cookie": cookie } : {}) }).end(body);
  const token = /refresh=(\d+)/.exec(req.headers.cookie ?? "")?.[1];
  if (url.pathname === "/login") return html("<h1>Signed in</h1>", `refresh=${(valid = ++last)}; Path=/; HttpOnly; Max-Age=9999`);
  if (url.pathname === "/account") return token && Number(token) === valid ? html("<h1>My account</h1>", `refresh=${(valid = ++last)}; Path=/; HttpOnly; Max-Age=9999`) : html("<h1>Signed out</h1>");
  if (url.pathname === "/unsaved") return html("<h1>Draft</h1><input aria-label=Draft><script>addEventListener('beforeunload', (e) => e.preventDefault())</script>");
  if (url.pathname === "/long") return html(`<h1>Long</h1><div style="height:3000px"></div><p id="late" style="height:100px;width:100%;background:#fff"></p><script>new IntersectionObserver(([e]) => { if (e.isIntersecting) late.style.background = "#f00" }).observe(late)</script>`);
  if (url.pathname === "/wide") return html("<div style='width:900px'>Wide</div>");
  if (url.pathname === "/modal") return html("<button>Behind</button><p role=status>Card refused</p><dialog id=d><h2>Pay</h2><button>Confirm</button></dialog><script>d.showModal()</script>");
  if (url.pathname === "/slow") return void setTimeout(() => res.end("from the server"), 700);
  if (url.pathname === "/file.csv") return res.writeHead(200, { "content-disposition": "attachment; filename=file.csv" }).end("a,b");
  html(`<title>Form</title><h1>Form</h1><form action="/login"><label>Name <input name="name"></label><select aria-label="City"><option value="bzv">Brazzaville<option value="pnr">Pointe-Noire</select><input type="password" aria-label="Secret" value="hunter2"><button>Send</button></form>
    <button onclick="fetch('/slow').then(r=>r.text()).then(t=>answer.textContent=t)">Load</button><p id="answer">nothing yet</p>
    <button onclick="this.textContent=confirm('Sure?')?'yes':'no'">Ask</button><button onclick="fetch('/missing-page',{method:'PUT'});console.error('boom')">Break</button>
    <button onclick="this.textContent=event.isTrusted?'real':'script'">Trusted</button><a href="/file.csv">Get file</a><a href="/account" target="_blank">New tab</a>
    <button id="under">Under</button><div style="position:fixed;inset:auto 0 0 0;height:40px" id="cover"></div>`);
});
let last = 0;
let valid = 0;

function startServer(): ChildProcess {
  return spawn(process.execPath, [join(import.meta.dirname, "server.ts")], { env, stdio: ["ignore", "inherit", "inherit"] });
}

async function session(project = data): Promise<Client> {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(import.meta.dirname, "bridge.ts")], env, cwd: project, stderr: "ignore" }));
  clients.push(client);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { type: string; text?: string }[] };
  return (result.isError ? "ERROR " : "") + result.content.map((c) => c.text ?? c.type).join("\n");
}
const open = (path: string) => ({ do: "open", value: site + path });
const ref = (page: string, name: string) => page.split("\n").find((l) => l.startsWith("[") && l.includes(`"${name}"`))!.match(/^\[(.+?)\]/)![1];
const token = () => readFileSync(join(data, "token"), "utf8");
const view = (path: string, init: RequestInit = {}) => fetch(base + path, { ...init, headers: { cookie: `key=${token()}`, "content-type": "application/json", ...init.headers } });

before(async () => {
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  site = `http://127.0.0.1:${(web.address() as { port: number }).port}`;
  server = startServer();
  for (let i = 0; i < 60 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await delay(100);
});

after(async () => {
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
  server.kill();
  web.closeAllConnections();
  web.close();
  await delay(500);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("a page is read, filled and sent in few calls", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/")] });
  assert.match(page, /# Form/);
  assert.ok(!page.includes("hunter2"), "a password must never be shown");
  const filled = await call(s, "act", { steps: [{ do: "fill", ref: ref(page, "Name"), value: "Alice" }, { do: "fill", ref: ref(page, "City"), value: "Pointe-Noire" }] });
  assert.match(filled, /= Alice/);
  assert.match(filled, /= Pointe-Noire/);
  assert.match(await call(s, "act", { steps: [{ do: "fill", ref: ref(filled, "City"), value: "Paris" }] }), /ERROR.*no such option.*Brazzaville/);
  const loaded = await call(s, "act", { steps: [{ do: "click", ref: ref(filled, "Load") }] });
  assert.match(loaded, /from the server/, "act waits for the call a click starts");
  assert.match(await call(s, "act", { steps: [{ do: "click", ref: ref(loaded, "Send") }] }), /Signed in/);
  assert.match(await call(s, "act", { steps: [{ do: "click", ref: "0:99" }] }), /ERROR.*read the page again/);
  assert.match(await call(s, "act", { steps: [{ do: "open", value: "file:///C:/Windows/win.ini" }] }), /ERROR.*only http/);
});

test("dialogs, downloads, tabs, logs, real clicks and pictures", async () => {
  const s = await session();
  let page = await call(s, "act", { steps: [open("/")] });
  page = await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Ask") }] });
  assert.match(page, /confirm "Sure\?" was accepted/);
  page = await call(s, "act", { steps: [{ do: "real_click", ref: ref(page, "Trusted") }] });
  assert.match(page, /"real"/);
  await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Break") }] });
  assert.match(await call(s, "logs"), /boom/);
  page = await call(s, "act", { steps: [{ do: "click", ref: ref(page, "Get file") }] });
  let after = page;
  for (let i = 0; i < 10 && !after.includes("Downloaded"); i++) {
    await delay(200);
    after = await call(s, "read");
  }
  assert.match(after, /Downloaded: .*file\.csv/);
  page = await call(s, "read");
  page = await call(s, "act", { steps: [{ do: "click", ref: ref(page, "New tab") }] });
  assert.match(page, /Tab 2 of 2/);
  assert.match(await call(s, "act", { steps: [{ do: "close_tab" }] }), /# Form/);
  assert.match(await call(s, "screenshot"), /image/);
  assert.equal(await call(s, "evaluate", { code: "() => 1 + 1" }), "2");
  assert.equal(await call(s, "evaluate", { code: "document.title" }), '"Form"');
});

test("a page that asks to confirm leaving does not stop the session", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/unsaved")] });
  await call(s, "act", { steps: [{ do: "type", ref: ref(page, "Draft"), value: "text" }] });
  const next = await call(s, "act", { steps: [open("/")] });
  assert.match(next, /# Form/);
  assert.match(next, /confirm leaving/);
  await s.close();
});

test("an open dialog hides the page behind it, not its messages", async () => {
  const s = await session();
  const page = await call(s, "act", { steps: [open("/modal")] });
  assert.match(page, /"Confirm"/);
  assert.match(page, /Card refused/);
  assert.ok(!page.includes("Behind"));
  await s.close();
});

test("a tour pictures every page, with what shows on scroll", async () => {
  const s = await session();
  const answer = await call(s, "tour", { urls: [`${site}/long`, `${site}/wide`, "http://127.0.0.1:9/"], sizes: ["390x844"] });
  const lines = answer.split("\n");
  assert.equal(lines.length, 3);
  assert.match(lines[1], /too wide/);
  assert.match(lines[2], /failed/);
  assert.ok(readFileSync(lines[0].match(/: (\S.*\.jpg)/)![1]).length > 1000);
  const late = await call(s, "tour", { urls: [`${site}/long`], sizes: ["390x844"] }).then(() => call(s, "evaluate", { code: "document.getElementById('late').style.background" }));
  assert.match(late, /rgb\(255, 0, 0\)|#f00/);
  await s.close();
});

test("a named login survives sessions, a one-use token and a server restart, encrypted", async () => {
  let s = await session();
  await call(s, "act", { space: "tenant", steps: [open("/login")] });
  for (let i = 0; i < 3; i++) {
    await s.close();
    s = await session();
    assert.match(await call(s, "act", { space: "tenant", steps: [open("/account"), open("/account")] }), /My account/);
  }
  await delay(1200);
  server.kill();
  await delay(700);
  server = startServer();
  assert.match(await call(s, "act", { space: "tenant", steps: [open("/account")] }), /My account/, "the same session goes on after a restart");
  const files = readdirSync(join(data, "logins"));
  assert.equal(files.length, 1);
  assert.ok(!readFileSync(join(data, "logins", files[0])).includes("refresh"));
  assert.match(await call(s, "close_space", { space: "tenant", forget_login: true }), /Closed/);
  assert.equal(readdirSync(join(data, "logins")).length, 0);
  assert.match(await call(s, "act", { space: "tenant", steps: [open("/account")] }), /Signed out/);
  await call(s, "close_space", { space: "tenant" });
});

test("a session cannot enter the space of another one, nor of another project", async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await delay(300);
  const [a, b, other] = await Promise.all([session(), session(), session(tmpdir())]);
  await call(a, "act", { space: "tenant", steps: [open("/login")] });
  assert.match(await call(b, "read", { space: "tenant" }), /ERROR.*in use by another session/);
  assert.match(await call(b, "close_space", { space: "tenant" }), /ERROR.*another session/);
  assert.match(await call(other, "act", { space: "tenant", steps: [open("/account")] }), /Signed out/);
  assert.equal(await call(other, "spaces"), "tenant: yours, login kept");
  await call(b, "act", { steps: [open("/")] });
  assert.match(await call(b, "read", { space: "fourth" }), /ERROR.*All 3 spaces are in use/);
  await a.close();
  await delay(500);
  assert.match(await call(b, "act", { space: "tenant", steps: [open("/account")] }), /My account/, "free again once its session ended");
  await call(b, "close_space", { space: "tenant", forget_login: true });
});

test("the local port refuses other pages and callers without the token", async () => {
  assert.equal((await fetch(`${base}/spaces`)).status, 401);
  assert.equal((await fetch(`${base}/mcp`, { method: "POST", body: "{}" })).status, 401);
  assert.equal((await fetch(`${base}/enter?key=00`)).status, 401);
  assert.equal((await view("/spaces", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await view("/spaces")).status, 200);
});

test("the user watches, takes control, clicks, and gives back", async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await delay(300);
  const s = await session();
  await call(s, "act", { steps: [open("/")] });
  const [space] = (await (await view("/spaces")).json()) as { id: string }[];
  const input = (body: object) => view("/input", { method: "POST", body: JSON.stringify({ space: space.id, ...body }) });
  assert.equal((await input({ do: "click", x: 0.5, y: 0.5 })).status, 409);
  await input({ do: "take" });
  assert.match(await call(s, "act", { steps: [open("/")] }), /ERROR.*user has taken control/);
  assert.match(await call(s, "read"), /# Form/);
  assert.match(await call(s, "evaluate", { code: "1" }), /ERROR.*user has taken control/);
  assert.equal((await input({ do: "open", value: `${site}/login` })).status, 200);
  await delay(300);
  assert.match(await call(s, "read"), /Signed in/);
  const stream = await view(`/stream?space=${space.id}`);
  const first = await stream.body!.getReader().read();
  assert.match(Buffer.from(first.value!).toString(), /^data: \/9j\//);
  await input({ do: "give" });
  assert.match(await call(s, "act", { steps: [open("/")] }), /# Form/);
  const journal = readFileSync(join(data, "journal.jsonl"), "utf8");
  assert.match(journal, /user-took-control[\s\S]*user-gave-back/);
});

test("a session killed without a goodbye frees its spaces", async () => {
  const s = await session();
  await call(s, "act", { space: "killed", steps: [open("/")] });
  process.kill((s.transport as StdioClientTransport).pid!);
  const next = await session();
  let answer = "";
  for (let i = 0; i < 12 && !/# Form/.test(answer); i++) {
    await delay(400);
    answer = await call(next, "act", { space: "killed", steps: [open("/")] });
  }
  assert.match(answer, /# Form/);
});
