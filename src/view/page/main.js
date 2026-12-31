const { texts: t, screens } = JSON.parse(document.getElementById("settings").textContent);
const $ = (id) => document.getElementById(id);
const REFRESH_MS = 1500;
const THUMBNAILS_MS = 3000;
const ERROR_MS = 5000;

let spaces = [];
let current;
let steps = [];
let source;
let shownStep;
let controlUntil = 0;
let problem = { text: "", until: 0 };
const tiles = new Map();

const selected = () => spaces.find((s) => s.id === current);
const mine = () => selected()?.yours ?? false;
const nameOf = (s) => (s.kept ? s.name : `${t.throwaway} ${s.name.slice(1, 5)}`);
const small = matchMedia("(max-width: 760px)");
const touch = matchMedia("(pointer: coarse)");
const TYPED_FIRST_MS = 500;

function complain(text, ms = ERROR_MS) {
  problem = { text, until: Date.now() + ms };
  drawState();
}

async function send(space, body) {
  const response = await fetch("/input", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ space, ...body }) }).catch(() => null);
  const answer = await response?.json().catch(() => ({}));
  if (!response) complain(t.gone);
  else if (answer.error) complain(answer.error === "closed" ? t.empty : answer.error);
}

const waiting = [];
let sending = false;
let sent = Promise.resolve();
async function control(action) {
  const space = current;
  await Promise.race([sent, new Promise((resolve) => setTimeout(resolve, TYPED_FIRST_MS))]);
  await send(space, { do: action });
  await refresh();
}

function post(body) {
  if (!current) return;
  const last = waiting.at(-1);
  if (body.do === "text" && last?.body.do === "text" && last.space === current) last.body.value += body.value;
  else waiting.push({ space: current, body });
  if (!sending) sent = sendWaiting();
}

async function sendWaiting() {
  sending = true;
  while (waiting.length > 0) {
    const next = waiting.shift();
    await send(next.space, next.body);
  }
  sending = false;
  await refresh();
}

function select(id) {
  if (id === current) return;
  current = id;
  source?.close();
  steps = [];
  shownStep = undefined;
  $("picture").removeAttribute("src");
  $("mark").classList.remove("hit");
  if (!id) return;
  source = new EventSource(`/stream?steps&space=${encodeURIComponent(id)}`);
  source.onmessage = (event) => {
    $("picture").src = `data:image/jpeg;base64,${event.data}`;
  };
  source.addEventListener("steps", (event) => {
    steps = JSON.parse(event.data);
    drawSteps();
    drawState();
  });
}

async function refresh() {
  const response = await fetch("/spaces").catch(() => null);
  if (!response?.ok) return complain(t.gone, REFRESH_MS * 2);
  spaces = await response.json();
  if (!selected()) select(spaces[0]?.id);
  controlUntil = Date.now() + (selected()?.leftMs ?? 0);
  draw();
}

function light(element, space) {
  element.classList.toggle("yours", space?.yours ?? false);
  element.classList.toggle("working", space?.working ?? false);
}

function createTile(id) {
  const tile = document.createElement("button");
  tile.className = "monitor";
  tile.innerHTML = '<div class="glass"><img alt=""></div><div class="strip"><i></i><span><b></b><small></small></span><i></i></div>';
  tile.onclick = () => {
    select(id);
    draw();
  };
  tiles.set(id, tile);
  return tile;
}

function drawWall() {
  const wall = $("wall");
  for (const [id, tile] of tiles)
    if (!spaces.some((s) => s.id === id)) {
      tile.remove();
      tiles.delete(id);
    }
  spaces.forEach((space, i) => {
    const tile = tiles.get(space.id) ?? createTile(space.id);
    if (wall.children[i] !== tile) wall.insertBefore(tile, wall.children[i] ?? null);
    tile.querySelector("b").textContent = nameOf(space);
    tile.querySelector("small").textContent = space.project;
    tile.setAttribute("aria-pressed", String(space.id === current));
    light(tile, space);
  });
  const free = [...wall.querySelectorAll(".free")];
  const missing = Math.max(0, screens - spaces.length);
  free.slice(missing).forEach((slot) => slot.remove());
  for (let i = free.length; i < missing; i++) {
    const slot = document.createElement("div");
    slot.className = "free";
    slot.textContent = t.free;
    wall.append(slot);
  }
}

function drawSteps() {
  const latest = steps.at(-1);
  const fresh = latest !== undefined && shownStep !== undefined && latest.at > shownStep;
  $("activity").querySelector("ol").replaceChildren(
    ...steps.toReversed().map((step, i) => {
      const line = document.createElement("li");
      if (fresh && i === 0) line.className = "new";
      const time = document.createElement("time");
      time.textContent = new Date(step.at).toLocaleTimeString(t.lang, { hour12: false });
      const text = document.createElement("span");
      text.textContent = step.text;
      line.append(time, text);
      return line;
    }),
  );
  shownStep = latest?.at ?? 0;
  if (!fresh) return;
  if (latest.x === undefined) return;
  const mark = $("mark");
  mark.classList.remove("hit");
  mark.style.left = `${latest.x * 100}%`;
  mark.style.top = `${latest.y * 100}%`;
  void mark.offsetWidth;
  mark.classList.add("hit");
}

function drawState() {
  const space = selected();
  const title = !space ? "" : space.yours ? t.youHave : space.working ? t.sessionHas : t.sessionWaits;
  const status = document.querySelector("#who strong");
  if (status.textContent !== title) status.textContent = title;
  const left = Math.max(0, Math.ceil((controlUntil - Date.now()) / 1000));
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  const watching = (small.matches && steps.at(-1)?.text) || (space?.url === "about:blank" ? t.blank : space?.url.replace(/^https?:\/\//, "").split(/[?#]/)[0]);
  const failing = Date.now() < problem.until;
  if ($("problem").textContent !== (failing ? problem.text : "")) $("problem").textContent = failing ? problem.text : "";
  $("detail").textContent = failing ? "" : space?.yours ? `${t.returnsIn} ${clock}.` : (watching ?? "");
  $("empty").textContent = !space && Date.now() < problem.until ? problem.text : t.empty;
}

function fit() {
  const { width = 1280, height = 800 } = selected() ?? {};
  const stage = $("stage");
  const sides = small.matches ? 12 : 18;
  const strip = small.matches ? 38 : 49;
  const scale = Math.max(0, Math.min((stage.clientWidth - sides) / width, (stage.clientHeight - strip) / height));
  $("screen").style.width = `${width * scale}px`;
  $("screen").style.height = `${height * scale}px`;
}

function draw() {
  const space = selected();
  document.body.classList.toggle("empty", !space);
  document.body.classList.toggle("mine", mine());
  drawWall();
  light($("main"), space);
  const project = document.createElement("b");
  project.textContent = space?.project ?? "";
  $("label").replaceChildren(project, ` ${space ? nameOf(space) : ""}`);
  $("take").textContent = mine() ? t.give : t.take;
  $("picture").alt = space ? `${t.pageOf} ${space.project}` : "";
  for (const field of document.querySelectorAll("[data-mine]")) field.disabled = !mine();
  if (document.activeElement !== $("address")) $("address").value = space?.url ?? "";
  drawState();
  fit();
}

async function refreshThumbnails() {
  if (!document.hidden)
    for (const [id, tile] of [...tiles]) {
      const picture = await fetch(`/thumbnail?space=${encodeURIComponent(id)}`).then((r) => (r.ok ? r.blob() : null), () => null);
      if (!picture) continue;
      const reader = new FileReader();
      reader.onload = () => {
        tile.querySelector("img").src = reader.result;
      };
      reader.readAsDataURL(picture);
    }
  setTimeout(refreshThumbnails, THUMBNAILS_MS);
}

$("take").onclick = async () => {
  await control(mine() ? "give" : "take");
  if (mine() && !touch.matches) $("typing").focus({ preventScroll: true });
};
$("back").onclick = () => post({ do: "back" });
$("window").onclick = () => {
  complain(t.signIn, 15_000);
  post({ do: "window" });
};
$("address").onkeydown = (event) => {
  const value = event.target.value.trim();
  if (event.key === "Enter" && value) post({ do: "open", value: /^https?:/.test(value) ? value : `https://${value}` });
};
$("text").onkeydown = (event) => {
  if (event.key !== "Enter" || event.isComposing || !event.target.value) return;
  post({ do: "text", value: event.target.value });
  event.target.value = "";
};
for (const key of document.querySelectorAll("[data-key]")) key.onclick = () => post({ do: "key", value: key.dataset.key });

const typing = $("typing");
const sendTyped = () => {
  const { value } = typing;
  typing.value = "";
  if (value) post({ do: "text", value });
};
typing.oninput = (event) => {
  if (!event.isComposing) sendTyped();
};
typing.addEventListener("compositionend", sendTyped);
typing.onkeydown = (event) => {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (!/^(Enter|Backspace|Delete|Escape|Tab|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(event.key)) return;
  event.preventDefault();
  post({ do: "key", value: event.shiftKey ? `Shift+${event.key}` : event.key });
};

const picture = $("picture");
const spot = (event) => {
  const box = picture.getBoundingClientRect();
  const within = (value) => Math.min(1, Math.max(0, value));
  return { x: within((event.clientX - box.x) / box.width), y: within((event.clientY - box.y) / box.height) };
};
let pressed;
picture.onpointerdown = (event) => {
  pressed = { y: event.clientY, at: spot(event) };
};
picture.onpointerup = (event) => {
  if (!mine() || !pressed) return;
  const moved = pressed.y - event.clientY;
  if (event.pointerType === "touch" && Math.abs(moved) > 12) post({ do: "wheel", ...pressed.at, value: moved * 2 });
  else post({ do: "click", ...pressed.at });
  pressed = undefined;
};
picture.onclick = (event) => {
  if (mine() && event.pointerType !== "touch") typing.focus({ preventScroll: true });
};
picture.addEventListener("wheel", (event) => {
  if (!mine()) return;
  event.preventDefault();
  post({ do: "wheel", ...spot(event), value: event.deltaY });
}, { passive: false });

$("wall").style.setProperty("--screens", String(screens));
new ResizeObserver(fit).observe($("stage"));
setInterval(drawState, 1000);
setInterval(refresh, REFRESH_MS);
await refresh();
refreshThumbnails();
