/* Zustand, Bildschirmwechsel und kleine Oberflächen-Helfer. */
export const S = {
  screen: "home", docs: [], ri: 0, di: 0, backTo: "home", sumIds: [], batchLabel: "", recent: [],
  crop: null, pv: null, busyText: "", progress: null, err: null, editName: false, eingang: null, dupLimited: false,
  browse: [], pick: null, rule: null, settingsBack: "home", authError: ""
};
export const views = {};
export function render() {
  const a = document.activeElement;
  if (a && a.classList.contains("field") && S.screen === "review" && S.editName) return;
  const app = document.getElementById("app"), nodes = views[S.screen]();
  app.replaceChildren(...[nodes].flat(Infinity).filter(Boolean));
}
export function go(screen, busy) { S.screen = screen; if (busy !== undefined) S.busyText = busy; render(); window.scrollTo(0, 0); }

export const h = (tag, a, ...kids) => {
  const e = document.createElement(tag);
  for (const k in (a || {})) {
    const v = a[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "html") e.innerHTML = v;   // nur für feste SVG-Zeichnungen aus dem Programm
    else if (v === true) e.setAttribute(k, "");
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};
export const svg = (d, s = 24) => h("span", { html: `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`, style: "display:grid;place-items:center" });
export const I = {
  cam: '<path d="M4 8h3l1.6-2.4h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chev: '<path d="M9 6l6 6-6 6"/>', back: '<path d="M15 6l-6 6 6 6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  up: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>', rot: '<path d="M20 11a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10"/>'
};
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const pl = (n, a, b) => n === 1 ? `1 ${a}` : `${n} ${b}`;
export const timeLabel = ts => {
  const d = new Date(ts), n = new Date(), t = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, n)) return "Heute " + t;
  const y = new Date(n); y.setDate(n.getDate() - 1);
  if (same(d, y)) return "Gestern " + t;
  return d.toLocaleDateString("de-DE", { day: "numeric", month: "short" });
};
export function sheet({ title, text, ok, alt, altLink, input, value }) {
  return new Promise(res => {
    const close = v => { o.remove(); res(v); };
    const inp = input ? h("input", { class: "field", type: "text", value: value || "", autocapitalize: "sentences", enterkeyhint: "done", "aria-label": title }) : null;
    const o = h("div", { class: "overlay", onclick: e => { if (e.target === o) close(null); } },
      h("div", { class: "sheet", role: "dialog", "aria-modal": "true" },
        h("h2", {}, title), text ? h("p", {}, text) : null, inp,
        h("button", { class: "btn", onclick: () => close(inp ? inp.value.trim() || null : "ok") }, ok),
        alt ? h("button", { class: altLink ? "link" : "btn sec", onclick: () => close("alt") }, alt) : null,
        h("button", { class: "link", onclick: () => close(null) }, "Abbrechen")));
    o._close = close; document.body.append(o); setTimeout(() => (inp || o.querySelector(".btn")).focus(), 50);
  });
}
/* Mit „Rückgängig“ bleibt die Meldung 12 s stehen, damit man sie in Ruhe antippen kann */
export function toast(text, undo, ms = undo ? 12000 : 4500) {
  document.querySelectorAll(".toast").forEach(t => t.remove());
  const t = h("div", { class: "toast", role: "status" }, h("span", {}, text), undo ? h("button", { onclick: () => { undo(); t.remove(); } }, "Rückgängig") : null);
  document.body.append(t); setTimeout(() => t.remove(), ms);
}
/* Kurze Bestätigung oben, verdeckt keine Knöpfe */
export function notice(text) {
  document.querySelectorAll(".toast").forEach(t => t.remove());
  const t = h("div", { class: "toast top-note", role: "status" }, h("span", {}, text));
  document.body.append(t); setTimeout(() => t.remove(), 3000);
}
export const topbar = (title, left, right) => h("div", { class: "top" }, left || h("h1", {}, title), right || h("span"));
export const backBtn = (to, label = "Zurück") => h("button", { class: "back", onclick: typeof to === "function" ? to : () => go(to) }, svg(I.back, 24), label);
export const crumb = (segs, isNew) => h("div", { class: "crumb" }, segs.flatMap((s, i) => [
  i ? h("span", { class: "sep" }, "›") : null, h("span", { class: i === segs.length - 1 ? "last" : "" }, s)
]).concat(isNew ? [h("span", { class: "badge" }, "NEU")] : []));
