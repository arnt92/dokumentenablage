/* Inhaltliche Duplikatprüfung vor dem Ablegen: Kandidaten herunterladen, Text vergleichen, Hinweiskarte.
   Läuft nur auf dem Gerät (pdf.js und Texterkennung), nie über die KI. */
import { h } from "./ui.js";
import * as graph from "./graph.js";
import * as store from "./store.js";
import { rankCandidates, compareTexts, pickHit } from "./similar.js";
import { pdfText, renderPdf } from "./pdfutil.js";
import { recognize } from "./ocr.js";

const BUDGET = 10000;          // ganze Prüfung je Dokument
const MAX_BYTES = 25 * 1024 * 1024;
const isPdf = name => /\.pdf$/i.test(name);
const within = (promise, ms) => new Promise(res => { const t = setTimeout(() => res(undefined), ms); promise.then(v => { clearTimeout(t); res(v); }, () => { clearTimeout(t); res(undefined); }); });

/* Text der ersten Seite: Textebene, sonst Texterkennung */
async function firstPageText(blob, name, signal) {
  if (isPdf(name)) {
    const t = await pdfText(blob, 1);
    if ((t.text.match(/\p{L}/gu) || []).length >= 80) return t.text;
    const r = await renderPdf(blob, 1, 2000, 0.9);
    r.pages.forEach(p => URL.revokeObjectURL(p.url));
    blob = r.pages[0].blob;
  }
  if (signal.aborted) return "";
  return (await recognize([blob], null, signal)).text;
}
/* Eigener Text, möglichst nur die erste Seite */
const ownText = ocr => ocr?.lines?.length ? ocr.lines.filter(l => (l.page || 1) === 1).map(l => l.t).join("\n") : ocr?.text || "";

async function compare(results, text, signal) {
  for (const r of results) {
    if (signal.aborted) return;
    try {
      const live = await graph.item(r.file.id);   // nie nur dem Index glauben
      if (!live || live.deleted) { store.indexRemove(r.file.id); r.gone = true; continue; }
      r.live = live;
      if (!text || !navigator.onLine || live.size > MAX_BYTES || signal.aborted) continue;
      r.blob = await graph.download(r.file.id);
      if (signal.aborted) return;
      const other = await firstPageText(r.blob, r.file.name, signal);
      if (signal.aborted) return;
      r.cmp = compareTexts(text, other);
      if (r.cmp.level === "hoch") return;
    } catch (e) { if (!signal.aborted) console.warn("Vergleich nicht möglich", e?.message || e); }
  }
}

/* cands: Dateien aus dem Index und dem Zielordner. Liefert { file, level } oder null. */
export async function findContentDup({ cands, name, targetPath, meta, selfId, ocr }) {
  const results = rankCandidates(cands, { name, targetPath, meta, selfId, regeln: store.data.regeln });
  if (!results.length) return null;
  const ctl = new AbortController();
  let finished = false;
  await within(compare(results, ownText(ocr), ctl.signal).then(() => { finished = true; }), BUDGET);
  if (!finished) ctl.abort();   // Zeit um: was bis hierher bekannt ist, plus Name und Datum
  const hit = pickHit(results.filter(r => !r.gone));
  if (!hit) return null;
  let live = hit.live;
  if (!live) {
    live = await within(graph.item(hit.file.id), 3000);
    if (live === null) { store.indexRemove(hit.file.id); return null; }
  }
  const file = { ...hit.file, webUrl: live?.webUrl || "", size: live?.size ?? hit.file.size, q: live?.file?.hashes?.quickXorHash || hit.file.q };
  return { file, level: hit.level, thumb: await within(thumbnail(hit.blob, file.name), 3000) || "" };
}
async function thumbnail(blob, name) {
  if (!blob) return "";
  if (!isPdf(name)) return URL.createObjectURL(blob);
  return (await renderPdf(blob, 1, 500, 0.8)).pages[0].url;
}

/* Hinweiskarte. Liefert "skip" | "keep" | "replace" | null (abgebrochen). */
export function dupCard({ file, level, thumb }, { inbox, title }) {
  return new Promise(res => {
    const close = v => { o.remove(); res(v); };
    const url = file.webUrl && file.webUrl.startsWith("https://") ? file.webUrl : "";
    const img = thumb ? h("img", { src: thumb, alt: "Vorschau der vorhandenen Datei" }) : null;
    if (img) img.addEventListener("error", () => img.remove());
    const o = h("div", { class: "overlay", onclick: e => { if (e.target === o) close(null); } },
      h("div", { class: "sheet dupcard", role: "dialog", "aria-modal": "true" },
        h("h2", {}, title),
        h("p", {}, "Liegt vermutlich schon ab: ", h("b", {}, `${file.path}/${file.name}`.replace(/^\//, "")), ` (Ähnlichkeit ${level})`),
        img && url ? h("a", { href: url, target: "_blank", rel: "noopener", class: "dupthumb" }, img) : img ? h("div", { class: "dupthumb" }, img) : null,
        url ? h("a", { href: url, target: "_blank", rel: "noopener", class: "link" }, "In OneDrive öffnen") : null,
        inbox ? h("p", { class: "small" }, "„Nicht ablegen“ löscht nichts: Die Datei bleibt im Eingang.") : null,
        h("button", { class: "btn", onclick: () => close("skip") }, "Nicht ablegen"),
        h("button", { class: "btn sec", onclick: () => close("keep") }, "Trotzdem ablegen"),
        h("button", { class: "btn sec", onclick: () => close("replace") }, "Vorhandene ersetzen"),
        h("button", { class: "link", onclick: () => close(null) }, "Abbrechen")));
    o._close = close; document.body.append(o); setTimeout(() => o.querySelector(".btn").focus(), 50);
  });
}
