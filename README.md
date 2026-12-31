# Shared browser

One Chrome for every Claude Code session on a Windows PC, driven over MCP. Each session works in its own spaces, with its own cookies, and you can watch them live and take control.

![The live view: three open spaces, and the session that has control clicking in a demo shop](docs/live-view.png)

- **Windows only**: saved logins are encrypted with the data protection of Windows.
- **Test and demo accounts only**: a session acts by itself in whatever it is signed in to, so never sign in with a personal account.

## How it works

- `src/bridge.ts` is the MCP server Claude Code starts for each session. It starts the shared server when needed, carries messages to it, and connects again by itself after a restart.
- `src/server.ts` listens on `127.0.0.1:8951`. It holds the browser, the spaces, the MCP sessions and the page where the user watches.
- A space without a name is thrown away with its session. A named space keeps its login: saved after each network call, encrypted with a key Windows ties to the user account, and restored next time in the same project.
- A page is read once its calls, changes and fade-ins are over, within 5 s. After that, the calls still running are named.
- Full pictures put bars held at the bottom of the screen at the end of the page, unroll a block that scrolls in place of the page, and come in parts of 2000 px.
- `tour` pictures many pages at phone and desktop size in one call. Full pictures first scroll through the page, so sections that appear on scroll are not empty.
- A project is the git repository around the working folder of the session, worktrees included, or that folder itself when there is none.
- Questions of a page (`alert`, `confirm`, `prompt`, leaving with unsaved input) are accepted, and the session is told. `refuse_next` and `answer_next` refuse or answer the next one.
- One session at a time can use a space. When the session ends, even killed, its spaces close and are free again.
- Chrome closes in the background when no space is open. Idle spaces close after 30 minutes, or sooner when memory is short.

## Install

Needs Windows, Node 22.18 or newer and Google Chrome.

```sh
git clone https://github.com/chrismoussounda/shared-browser.git
cd shared-browser
npm ci
claude mcp add --scope user shared-browser -- node C:/path/to/shared-browser/src/bridge.ts
```

Give the full path of the folder, then restart the open sessions.

## Watch and take control

```sh
node src/open-view.ts
```

The page shows every open space, in French when the browser is in French, else in English. The lamps under a screen are green while its session works and red while you have control. The list says what the session does, never what it types, and a circle marks where it clicks.

**Take control** pauses the session and lets you click, scroll and type in the page, until you give control back or stop for five minutes. **Real window** opens a normal Chrome window for sites that refuse a sign-in without one, such as Google; close it, or give control back, and the login goes into the space.

While you are in control, `POST /input` with `{ "space", "do": "size", "width", "height" }` sets the size of the page (240 to 2560 px), for a client that shows it on a phone. The session is told with its next read.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `SHARED_BROWSER_PORT` | `8951` | Local port |
| `SHARED_BROWSER_DATA` | `%LOCALAPPDATA%\shared-browser` | Logins, files, journal, server log |
| `SHARED_BROWSER_MAX_SPACES` | `8` | Open spaces at the same time |
| `SHARED_BROWSER_MIN_FREE_MB` | `500` | Below this free memory, no new space opens |
| `SHARED_BROWSER_IDLE_MS` | `1800000` | Time before an unused space closes |
| `SHARED_BROWSER_USER_CONTROL_MS` | `300000` | Time before control goes back to the session |
| `SHARED_BROWSER_LOST_SESSION_MS` | `30000` | Time before a killed session is forgotten |
| `SHARED_BROWSER_WAIT_TEXT_MS` | `15000` | Time `wait_text` waits before it fails |

## Limits

- The token of the local port keeps out web pages and other Windows users, not programs of the same user.
- A page that does not answer for 10 seconds is reported as frozen. `evaluate` stops after 30 seconds.
- Every space is private, as in an incognito window, so sites cannot send push notifications to it.

## Check

```sh
npm run check
npm test
```

Each test file starts its own server and its own Chrome; two run at a time. GitHub runs the same checks on every pull request.

## License

[MIT](LICENSE). The font of the live view, Barlow, is under the [SIL Open Font License](src/view/page/fonts/OFL.txt).
