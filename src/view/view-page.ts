export const VIEW_PAGE = `<!doctype html>
<html lang="fr">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,interactive-widget=resizes-content">
<title>Navigateur partagé</title>
<style>
  :root { color-scheme: light dark; --line: color-mix(in srgb, currentColor 18%, transparent); --on: #1f6f5c; }
  * { box-sizing: border-box }
  body { margin: 0; font: 15px/1.4 system-ui, sans-serif; display: grid; grid-template-rows: auto auto 1fr auto; height: 100dvh }
  nav, .bar { display: flex; gap: 8px; padding: 8px; overflow-x: auto; border-bottom: 1px solid var(--line) }
  button, input { font: inherit; min-height: 40px; padding: 0 12px; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: inherit; white-space: nowrap }
  button { cursor: pointer }
  button[aria-pressed=true] { background: var(--on); border-color: var(--on); color: #fff }
  button:disabled, input:disabled { opacity: .45; cursor: default }
  input { flex: 1; min-width: 120px }
  main { overflow: auto; display: grid; place-items: start center; background: color-mix(in srgb, currentColor 6%, transparent) }
  main img { max-width: 100%; display: block; outline: 0; touch-action: pan-x pan-y }
  main img.mine { cursor: crosshair; touch-action: none; box-shadow: 0 0 0 3px var(--on) }
  p { margin: 0; padding: 8px; min-height: 38px }
</style>
<nav id="spaces" aria-label="Espaces"></nav>
<div class="bar">
  <button id="take" aria-pressed="false">Prendre la main</button>
  <button id="back" data-mine>Retour</button>
  <input id="address" data-mine aria-label="Adresse" inputmode="url">
  <button id="window" data-mine title="Pour les sites qui refusent la connexion ici, comme Google">Ouvrir une vraie fenêtre</button>
</div>
<main><p id="empty" hidden>Aucun espace ouvert. Il en apparaît un dès qu’une session ouvre une page.</p><img id="screen" alt="" tabindex="0"></main>
<div class="bar">
  <input id="text" data-mine aria-label="Texte à écrire" placeholder="Texte à écrire dans la page">
  <button id="send" data-mine>Écrire</button>
  <button data-key="Enter" data-mine>Entrée</button>
  <button data-key="Backspace" data-mine>Effacer</button>
  <button data-key="Tab" data-mine>Tab</button>
</div>
<p id="note" role="status"></p>
<script>
  const $ = (id) => document.getElementById(id);
  let current, mine = false, source, list = [];
  const note = (t) => { $("note").textContent = t };
  const send = async (space, body) => {
    const r = await fetch("/input", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ space, ...body }) }).catch(() => null);
    const a = r && await r.json().catch(() => ({}));
    note(!r ? "Le programme ne répond plus." : a.error ? a.error : "");
    refresh();
  };
  // One at a time, or fast typing arrives in the wrong order.
  const waiting = [];
  let sending = false;
  const post = async (body) => {
    if (!current) return;
    if (body.do === "take" || body.do === "give") return send(current, body);
    const last = waiting.at(-1);
    if (body.do === "text" && last?.body.do === "text" && last.space === current) last.body.value += body.value;
    else waiting.push({ space: current, body });
    if (sending) return;
    sending = true;
    while (waiting.length) { const next = waiting.shift(); await send(next.space, next.body) }
    sending = false;
  };
  const select = (id) => {
    current = id; source?.close(); $("screen").removeAttribute("src");
    if (!id) return;
    source = new EventSource("/stream?space=" + encodeURIComponent(id));
    source.onmessage = (e) => { $("screen").src = "data:image/jpeg;base64," + e.data };
  };
  const refresh = async () => {
    const r = await fetch("/spaces").catch(() => null);
    if (!r?.ok) { note("Le programme ne répond plus."); return }
    list = await r.json();
    if (!list.some((s) => s.id === current)) select(list[0]?.id);
    $("empty").hidden = list.length > 0;
    $("spaces").replaceChildren(...list.map((s) => {
      const b = document.createElement("button");
      const host = /^https?:/.test(s.url) ? new URL(s.url).host : "page vide";
      b.textContent = s.project + " · " + (s.kept ? s.name : "jetable " + s.name.slice(1, 4)) + " · " + host;
      b.setAttribute("aria-pressed", s.id === current);
      b.onclick = () => { select(s.id); refresh() };
      return b;
    }));
    const s = list.find((s) => s.id === current);
    mine = !!s?.yours;
    $("take").disabled = !s;
    $("take").setAttribute("aria-pressed", mine);
    $("take").textContent = mine ? "Rendre la main" : "Prendre la main";
    $("screen").classList.toggle("mine", mine);
    $("screen").alt = s ? "Page de " + s.project : "";
    for (const e of document.querySelectorAll("[data-mine]")) e.disabled = !mine;
    if (document.activeElement !== $("address")) $("address").value = s?.url ?? "";
  };
  const spot = (e) => { const r = $("screen").getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.x) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.y) / r.height)) } };
  $("take").onclick = () => post({ do: mine ? "give" : "take" });
  $("back").onclick = () => post({ do: "back" });
  $("window").onclick = () => { note("Connectez-vous dans la fenêtre ouverte sur le PC, puis fermez-la."); post({ do: "window" }) };
  $("address").onkeydown = (e) => { if (e.key === "Enter") post({ do: "open", value: /^https?:/.test(e.target.value) ? e.target.value : "https://" + e.target.value }) };
  const write = () => { const v = $("text").value; if (v) { $("text").value = ""; post({ do: "text", value: v }) } };
  $("send").onclick = write;
  $("text").onkeydown = (e) => { if (e.key === "Enter") write() };
  for (const b of document.querySelectorAll("[data-key]")) b.onclick = () => post({ do: "key", value: b.dataset.key });
  let start;
  $("screen").onpointerdown = (e) => { start = { x: e.clientX, y: e.clientY, at: spot(e) } };
  $("screen").onpointerup = (e) => {
    if (!mine || !start) return;
    const dy = start.y - e.clientY;
    if (e.pointerType === "touch" && Math.abs(dy) > 12) post({ do: "wheel", ...start.at, value: dy * 2 });
    else post({ do: "click", ...start.at });
    start = undefined;
  };
  $("screen").onwheel = (e) => { if (mine) { e.preventDefault(); post({ do: "wheel", ...spot(e), value: e.deltaY }) } };
  $("screen").onkeydown = (e) => {
    if (!mine || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) post({ do: "text", value: e.key });
    else if (/^(Enter|Backspace|Delete|Escape|Tab|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(e.key)) post({ do: "key", value: e.key });
    else return;
    e.preventDefault();
  };
  refresh(); setInterval(refresh, 1500);
</script>
</html>`;
