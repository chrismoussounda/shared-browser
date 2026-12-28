// Sent into the page by Playwright: each function can use nothing outside its own body.

declare global {
  interface Window {
    __refs?: Map<string, WeakRef<Element>>;
  }
}

export function readFrame(frameIndex: number): string {
  const out: string[] = [];
  const refs = (window.__refs = new Map());
  let count = 0;
  const interactive =
    "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[contenteditable=true]";
  const short = (text: string, max: number) => {
    const clean = text.trim().replace(/\s+/g, " ");
    return clean.length > max ? `${clean.slice(0, max)}… (${clean.length - max} more characters)` : clean;
  };

  const describe = (e: HTMLElement): string => {
    const ref = `${frameIndex}:${++count}`;
    refs.set(ref, new WeakRef(e));
    const input = e as HTMLInputElement;
    const labelled = e.getAttribute("aria-labelledby")?.split(" ").map((id) => document.getElementById(id)?.innerText ?? "").join(" ");
    const name = e.getAttribute("aria-label") || labelled || input.labels?.[0]?.innerText || e.innerText || input.placeholder || e.title || input.name || e.querySelector("img")?.alt || "";
    const kind = e.getAttribute("role") || e.tagName.toLowerCase() + (e.tagName === "INPUT" ? `:${input.type}` : "");
    let line = `[${ref}] ${kind} "${short(name, 80)}"`;
    if (e.tagName === "SELECT") line += ` = ${(e as HTMLSelectElement).selectedOptions[0]?.text ?? ""}`;
    else if (/^(checkbox|radio)$/.test(input.type)) line += input.checked ? " (checked)" : "";
    else if (input.type === "password") line += input.value ? " = (filled)" : "";
    else if (/^(INPUT|TEXTAREA)$/.test(e.tagName) && input.value) line += ` = ${short(input.value, 80)}`;
    for (const state of ["checked", "selected", "expanded", "pressed"]) if (e.getAttribute(`aria-${state}`) === "true") line += ` (${state})`;
    if (input.disabled || e.getAttribute("aria-disabled") === "true") line += " (disabled)";
    return line;
  };

  const walk = (root: Element | ShadowRoot) => {
    for (const e of root.children as Iterable<HTMLElement>) {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|svg)$/.test(e.tagName) || e.inert || e.getAttribute("aria-hidden") === "true") continue;
      // Styled checkboxes and file inputs are often invisible but still the element to act on.
      const hiddenInput = e.tagName === "INPUT" && /^(checkbox|radio|file)$/.test((e as HTMLInputElement).type);
      // No box of its own, but its children have theirs.
      const boxless = getComputedStyle(e).display === "contents";
      if (!hiddenInput && !boxless && !(e.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true)) continue;
      if (e.matches(interactive)) {
        out.push(describe(e));
        continue;
      }
      const own = [...e.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => (n as Text).data).join(" ");
      if (own.trim()) out.push((/^H[1-6]$/.test(e.tagName) ? "#".repeat(Number(e.tagName[1])) + " " : "") + short(own, 8000));
      if (e.shadowRoot) walk(e.shadowRoot);
      walk(e);
    }
  };
  const modal = [...document.querySelectorAll<HTMLElement>("dialog:modal,[aria-modal=true]")].filter((e) => e.checkVisibility()).at(-1);
  if (modal) {
    out.push("(A dialog is open: the page behind it is not listed)");
    walk(modal);
    // Toasts sit outside the dialog and often say why something failed.
    for (const e of document.querySelectorAll<HTMLElement>("[role=alert],[role=status],[aria-live]"))
      if (!modal.contains(e) && e.innerText.trim()) out.push(`${e.getAttribute("role") ?? "live"}: ${short(e.innerText, 2000)}`);
  } else if (document.body) walk(document.body);
  return out.join("\n");
}

export function clickRef(ref: string): string {
  const e = window.__refs?.get(ref)?.deref() as HTMLElement | undefined;
  if (!e?.isConnected) return "gone";
  if ((e as HTMLButtonElement).disabled) return "disabled";
  e.scrollIntoView({ block: "center", behavior: "instant" });
  const box = e.getBoundingClientRect();
  const top = (e.getRootNode() as Document).elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) as HTMLElement | null;
  if (box.width > 1 && top && !e.contains(top) && !top.contains(e) && !(e as HTMLInputElement).labels?.length)
    return `covered by ${top.tagName.toLowerCase()} "${(top.innerText || "").trim().slice(0, 40)}"`;
  e.focus();
  e.click();
  return "ok";
}

export function fillRef([ref, value]: [string, string]): string {
  const e = window.__refs?.get(ref)?.deref() as HTMLElement | undefined;
  if (!e?.isConnected) return "gone";
  if ((e as HTMLInputElement).disabled || (e as HTMLInputElement).readOnly) return "disabled";
  e.focus();
  if (e.isContentEditable) {
    document.execCommand("selectAll");
    document.execCommand("insertText", false, value);
    return "ok";
  }
  const input = e as HTMLInputElement;
  if (/^(checkbox|radio)$/.test(input.type)) {
    if (!/^(true|false)$/.test(value)) return 'fill a checkbox or radio with "true" or "false", or click it';
    if (String(input.checked) !== value) input.click();
    return String(input.checked) === value ? "ok" : "it did not change, click another choice";
  }
  if (input.type === "file") return "use upload for a file";
  const before = input.value;
  let next = value;
  if (e.tagName === "SELECT") {
    const options = [...(e as HTMLSelectElement).options];
    const option = options.find((o) => o.value === value) ?? options.find((o) => o.text.trim() === value.trim());
    if (!option) return `no such option, choose among: ${options.map((o) => o.text.trim()).slice(0, 30).join(", ")}`;
    next = option.value;
  } else if (!/^(INPUT|TEXTAREA)$/.test(e.tagName)) return "not a field";
  const proto = e.tagName === "TEXTAREA" ? HTMLTextAreaElement : e.tagName === "SELECT" ? HTMLSelectElement : HTMLInputElement;
  // React overrides the setter on the element itself and ignores values set through it.
  Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(e, next);
  // Chrome empties a date or number field given a wrong format, and says nothing.
  if (/^(date|time|datetime-local|month|week|number|color|range)$/.test(input.type) && input.value !== next) {
    const got = input.value;
    Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(e, before);
    const formats: Record<string, string> = { date: "2026-12-31", time: "14:30", "datetime-local": "2026-12-31T14:30", month: "2026-12", week: "2026-W53", number: "12.5", color: "#1f6f5c" };
    return `this ${input.type} field refuses "${value}"${formats[input.type] ? `, write it like ${formats[input.type]}` : `, nearest value: ${got}`}`;
  }
  e.dispatchEvent(new Event("input", { bubbles: true }));
  e.dispatchEvent(new Event("change", { bubbles: true }));
  return "ok";
}

/** Resolves once the page has stopped changing, or after `max` ms. */
export function waitForQuiet(max: number): Promise<void> {
  return new Promise((resolve) => {
    let timer = setTimeout(finish, 60);
    const limit = setTimeout(finish, max);
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(finish, 60);
    });
    function finish() {
      clearTimeout(timer);
      clearTimeout(limit);
      observer.disconnect();
      resolve();
    }
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

/** Scrolls down at a human pace: images and sections that appear on scroll would stay empty in a full picture. */
export async function showEverything(): Promise<void> {
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const step = Math.round(innerHeight * 0.7);
  for (let y = 0, n = 0; y < document.documentElement.scrollHeight && n < 60; y += step, n++) {
    scrollTo({ top: y, behavior: "instant" });
    await pause(90);
  }
  const images = [...document.images].filter((i) => !i.complete);
  await Promise.race([Promise.all(images.map((i) => new Promise((r) => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); }))), pause(3000)]);
  scrollTo({ top: 0, behavior: "instant" });
  await pause(100);
}

export async function waitForAnimations(max: number): Promise<void> {
  const running = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.race([Promise.allSettled(running.map((a) => a.finished)), new Promise((r) => setTimeout(r, max))]);
}
