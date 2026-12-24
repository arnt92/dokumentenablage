/* Dokumente in den Stapel holen (Kamera, Dateien, _Eingang) und auswerten. */
import { S, go, render, sheet, toast, notice, sleep, pl } from "./ui.js";
import { loadImg, scaled, toBlob, detectQuad, warpQuad, enhance, polyArea, rotate90, MAX_EDGE } from "./crop.js";
import { renderPdf, pdfText } from "./pdfutil.js";
import { recognize } from "./ocr.js";
import { classify, EINGANG } from "./rules.js";
import { today, buildName, cleanFolder } from "./names.js";
import * as store from "./store.js";
import * as graph from "./graph.js";
import * as fi from "./fileindex.js";
import { signedIn } from "./auth.js";
import { aiEnabled } from "./settings.js";
import { newId, persist, unpersist } from "./stack.js";

export const AI_NOTE = "KI nicht verfügbar – Regeln verwendet";
const EXT_IMG = /\.(jpe?g|png|webp|gif|heic|heif)$/i;

export const addDoc = d => { S.docs.push(d); persist(d); return d; };
export function dropDoc(d) { d.pages.forEach(p => URL.revokeObjectURL(p.url)); S.docs = S.docs.filter(x => x !== d); unpersist(d); }
export const invalidate = d => { d.res = null; d.ocr = null; d.pdfBlob = null; d.err = null; if (d.status !== "done") d.status = "open"; };
const newDoc = o => ({ id: newId(), order: Date.now() + S.docs.length, captured: today(), res: null, ocr: null, status: "open", origName: "", ...o });
const page = async (canvas, q = 0.9) => { const blob = await toBlob(canvas, q); return { blob, url: URL.createObjectURL(blob), w: canvas.width, h: canvas.height }; };

/* ---------- Kamera und Zuschnitt ---------- */
async function startCrop(canvas, det, extra) {
  const blob = await toBlob(canvas, 0.9);
  if (S.crop) URL.revokeObjectURL(S.crop.url);
  S.crop = { canvas, url: URL.createObjectURL(blob), quad: det.quad, w: canvas.width, h: canvas.height, status: det.method, diag: `Erkennung: ${det.method} (${det.info})`, ...extra };
}
export async function takePhoto(file, target, back, replace = null) {
  go("busy", "Foto wird ausgewertet …");
  try {
    const c = scaled(await loadImg(file), MAX_EDGE);
    S.busyText = "Dokument wird gesucht …"; render(); await sleep(30);
    const det = detectQuad(c);
    await startCrop(c, det, { target, back, replace });
    if (det.method === "Rand") assist(S.crop);
    go("crop");
  } catch { toast("Das Foto konnte nicht gelesen werden."); go(back); }
}
/* Notfall-Zuschnitt per KI, nur mit Schlüssel und wenn die eigene Erkennung nichts findet */
async function assist(C) {
  if (!aiEnabled() || !navigator.onLine) return;
  C.assist = "pending"; C.ctl = new AbortController();
  try {
    const { cropQuad } = await import("./ai.js");
    const q = await cropQuad(C.canvas, C.ctl.signal);
    if (q && !C.touched) { C.quad = q; C.status = "unsicher"; C.diag = "Erkennung: KI"; }
  } catch { C.diag = "KI nicht verfügbar – Ecken bitte von Hand setzen"; }
  C.assist = null;
  if (S.crop === C && S.screen === "crop" && C.refresh) C.refresh();
}
/* Zuschnitt: Foto 90° im Uhrzeigersinn drehen, danach Ränder neu suchen */
export async function rotateCrop() {
  const C = S.crop; if (!C || C.rotating) return;
  C.rotating = true;
  try {
    if (C.ctl) C.ctl.abort();
    const c = rotate90(C.canvas), det = detectQuad(c), blob = await toBlob(c, 0.9);
    if (S.crop !== C) return;
    URL.revokeObjectURL(C.url);
    Object.assign(C, { canvas: c, url: URL.createObjectURL(blob), quad: det.quad, w: c.width, h: c.height, status: det.method, diag: `Erkennung: ${det.method} (${det.info})`, touched: false, assist: null, ctl: null, turns: ((C.turns || 0) + 1) % 4 });
    if (det.method === "Rand") assist(C);
  } catch { toast("Das Foto konnte nicht gedreht werden."); }
  finally { C.rotating = false; }
  if (S.crop === C && S.screen === "crop") render();
}
/* Seite eines Scans 90° im Uhrzeigersinn drehen; wird so abgelegt */
export async function rotatePage(d, i) {
  const p = d.pages[i]; if (!p || d.kind !== "scan") return;
  const np = await page(rotate90(await loadImg(p.blob)));
  const at = d.pages.indexOf(p); if (at < 0) { URL.revokeObjectURL(np.url); return; }
  d.pages.splice(at, 1, np); URL.revokeObjectURL(p.url);
  invalidate(d); persist(d);
}
/* Wohin das Foto im Zuschnitt geht */
export function cropTarget(C) {
  const i = S.docs.findIndex(x => x.id === C.target), d = S.docs[i];
  if (!d) return "Neues Dokument";
  return C.replace != null && d.pages[C.replace] ? `Ersetzt Seite ${C.replace + 1} von Dokument ${i + 1}` : `Seite ${d.pages.length + 1} von Dokument ${i + 1}`;
}
export async function applyCrop(whole) {
  const C = S.crop; let done = ""; if (C.ctl) C.ctl.abort(); go("busy", "Zuschnitt wird gemacht …"); await sleep(40);
  try {
    const out = whole ? C.canvas : warpQuad(C.canvas, C.quad);
    enhance(out);
    const p = await page(out);
    let d = S.docs.find(x => x.id === C.target);
    const isNew = !d, replaced = !isNew && C.replace != null && !!d.pages[C.replace];
    if (isNew) { d = newDoc({ kind: "scan", pages: [], origName: C.origName || "" }); S.docs.push(d); }
    if (replaced) { const [old] = d.pages.splice(C.replace, 1, p); try { URL.revokeObjectURL(old.url); } catch {} }
    else d.pages.push(p);
    invalidate(d); persist(d);
    S.di = S.docs.indexOf(d);
    const nr = S.di + 1;
    done = isNew ? `Dokument ${nr} angelegt` : replaced ? `Seite ${C.replace + 1} von Dokument ${nr} ersetzt` : `Seite ${d.pages.length} zu Dokument ${nr} hinzugefügt`;
  } catch { toast("Das Foto konnte nicht verarbeitet werden."); }
  closeCrop(C);
  if (done) notice(done);
}
/* Foto gefällt nicht: aktuelles verwerfen und direkt neu aufnehmen (gleiches Ziel, gleiche Seite) */
export function retake(file) {
  const C = S.crop; if (!C) return takePhoto(file, null, "home");
  if (C.ctl) C.ctl.abort();
  URL.revokeObjectURL(C.url); S.crop = null;
  return takePhoto(file, C.target, C.back, C.replace);
}
export function closeCrop(C = S.crop) {
  if (!C) return;
  if (C.ctl) C.ctl.abort();
  URL.revokeObjectURL(C.url); S.crop = null;
  if (C.fromQueue) processQueue(); else go(C.back || "home");
}

/* ---------- Dateien (Bilder und PDF) ---------- */
export const fileKind = f => {
  const t = (f.type || "").toLowerCase(), n = (f.name || "").toLowerCase();
  if (t === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (t.startsWith("image/") || EXT_IMG.test(n)) return "image";
  return null;
};
async function addPdf(f) {
  S.busyText = "PDF wird geöffnet …"; render();
  const file = f.slice(0, f.size, "application/pdf"), r = await renderPdf(file, 4, 1300);
  addDoc(newDoc({ kind: "pdf", etype: "pdf", file, numPages: r.numPages, pages: r.pages, origName: f.name }));
  return "ok";
}
async function addImageFile(f) {
  const c = scaled(await loadImg(f), MAX_EDGE);
  S.busyText = "Dokument wird gesucht …"; render(); await sleep(30);
  const det = detectQuad(c), frac = polyArea(det.quad) / (c.width * c.height);
  if (det.method === "Rand" || frac > 0.9) {   // schon ein Scan: direkt übernehmen
    addDoc(newDoc({ kind: "scan", pages: [await page(c)], origName: f.name }));
    return "ok";
  }
  await startCrop(c, det, { target: "new", back: "home", fromQueue: true, origName: f.name });
  return "crop";
}
export async function handleFiles(files) {
  S.fileQueue = Array.from(files); S.skipped = []; S.queueTotal = S.fileQueue.length;
  go("busy", "Dateien werden geöffnet …");
  await processQueue();
}
async function processQueue() {
  while (S.fileQueue?.length) {
    const f = S.fileQueue.shift(), k = fileKind(f);
    S.busyText = S.queueTotal > 1 ? `Datei ${S.queueTotal - S.fileQueue.length} von ${S.queueTotal} …` : "Datei wird geöffnet …"; go("busy");
    if (!k) { S.skipped.push(`„${f.name}“ ist kein Bild und kein PDF.`); continue; }
    try {
      if ((k === "pdf" ? await addPdf(f) : await addImageFile(f)) === "crop") { go("crop"); return; }
    } catch { S.skipped.push(`„${f.name}“ konnte nicht gelesen werden.`); }
  }
  go("home");
  if (S.skipped?.length) { const m = S.skipped.slice(0, 2).join(" ") + (S.skipped.length > 2 ? ` (und ${S.skipped.length - 2} weitere)` : ""); S.skipped = []; toast(m); }
}

/* ---------- Eingang: Dateien aus _Eingang holen ---------- */
export async function loadEingang() {
  if (!signedIn() || !navigator.onLine) return;
  try {
    const root = await store.rootItem();
    const folder = (await graph.children(root.id)).find(c => c.folder && c.name === EINGANG);
    if (!folder) { S.eingang = null; return; }
    const files = (await graph.children(folder.id)).filter(c => c.file);
    const ok = files.filter(f => /\.pdf$/i.test(f.name) || EXT_IMG.test(f.name));
    S.eingang = { id: folder.id, ok, skip: files.length - ok.length };
    if (S.screen === "home") render();
  } catch { /* still */ }
}
async function importFile(f) {
  const isPdf = /\.pdf$/i.test(f.name), ext = isPdf ? ".pdf" : (f.name.match(EXT_IMG) || [""])[0].toLowerCase();
  const raw = await graph.download(f.id);
  const file = isPdf ? raw.slice(0, raw.size, "application/pdf") : raw;
  /* Stand beim Einlesen: vor dem Verschieben wird geprüft, ob die Datei noch genau so im Eingang liegt */
  const base = { kind: "eingang", src: "eingang", eid: f.id, size: f.size, etag: f.eTag || "", ctag: f.cTag || "", emod: f.lastModifiedDateTime || "", eparent: f.parentReference?.id || S.eingang?.id || "", ext, etype: isPdf ? "pdf" : "image", file, origName: f.name };
  if (isPdf) { const r = await renderPdf(file, 4, 1300); return newDoc({ ...base, numPages: r.numPages, pages: r.pages }); }
  return newDoc({ ...base, pages: [await page(scaled(await loadImg(file), MAX_EDGE))] });
}
export async function importEingang() {
  const E = S.eingang; if (!E?.ok.length) return;
  const todo = E.ok.filter(f => !S.docs.some(d => d.eid === f.id)), fails = [];
  if (!todo.length) { toast("Alles Neue ist schon im Stapel."); return; }
  go("busy", "Eingang wird gelesen …");
  for (let i = 0; i < todo.length; i++) {
    S.busyText = todo.length > 1 ? `Datei ${i + 1} von ${todo.length} wird geladen …` : "Datei wird geladen …"; render();
    try { addDoc(await importFile(todo[i])); } catch { fails.push(`„${todo[i].name}“ konnte nicht gelesen werden und bleibt im Eingang.`); }
  }
  go("home");
  if (E.skip) fails.push(`${pl(E.skip, "Datei ist", "Dateien sind")} nicht unterstützt und bleibt im Eingang.`);
  if (fails.length) toast(fails.slice(0, 2).join(" "));
  if (S.docs.length) analyzeAll();
}

/* ---------- Auswerten: Texterkennung, Regeln, optional KI ---------- */
export const extOf = d => d.kind === "eingang" && d.ext ? d.ext : ".pdf";
export function updateName(d) {
  const R = d.res;
  if (!R.nameManual) R.name = buildName({ datum: R.datum, absender: R.absender, art: R.art, ext: extOf(d) });
}
/* Vorschlagspfad gegen den echten Ordnerbaum prüfen: vorhandene Schreibweise übernehmen, Bereiche nie neu */
export function fitPath(path) {
  const segs = String(path || "").split("/").map(s => s.trim()).filter(Boolean).slice(0, 4), nodes = store.tree();
  if (!segs.length) return null;
  if (!nodes.length) return segs;
  const rs = fi.resolve(nodes, segs);
  if (!rs.chain.length) return segs[0] === EINGANG ? [EINGANG] : null;
  return [...rs.exact, ...rs.missing.map(cleanFolder).filter(Boolean)];
}
async function extractText(d, signal, progress) {
  if (d.etype === "pdf" && d.file) {
    const t = await pdfText(d.file, 3);
    if ((t.text.match(/\p{L}/gu) || []).length >= 80) return { text: t.text, lines: t.lines, quelle: "PDF-Text" };
    const r = await renderPdf(d.file, 3, 2000, 0.9);
    r.pages.forEach(p => URL.revokeObjectURL(p.url));
    return { ...await recognize(r.pages.map(p => p.blob), progress, signal), quelle: "Texterkennung" };
  }
  return { ...await recognize(d.pages.slice(0, 3).map(p => p.blob), progress, signal), quelle: "Texterkennung" };
}
function makeRes(d, r, { reason } = {}) {
  const fit = fitPath(r.ordner);
  const conf = fit && fit[0] !== EINGANG ? r.conf : "niedrig";
  const res = {
    pfad: fit || [EINGANG], absender: r.absender || "", art: r.art || "Dokument", datum: r.datum || d.captured || today(), datumQuelle: r.datumQuelle || "",
    conf, low: conf === "niedrig", ok: false, source: "regeln", off: [], nameManual: false, aiNote: "", begruendung: "",
    reason: conf !== "niedrig" ? "" : reason || (!fit ? "Ich kenne diesen Absender noch nicht." : "Ich bin mir bei diesem Dokument nicht sicher."),
    alts: []
  };
  for (const a of r.alternativen || []) { const p = fitPath(a); if (p && p.join("/") !== res.pfad.join("/")) res.alts.push(p.join("/")); }
  return res;
}
async function withAi(d, res, rules, signal) {
  const ai = await import("./ai.js");
  const images = d.pages.map(p => p.blob);
  const a = await ai.classify({
    pdf: d.etype === "pdf" ? d.file : null, pdfPages: d.numPages || 1, images, text: d.ocr.text, today: today(), rules,
    paths: store.folderPaths(), senders: store.data.regeln.absender.map(x => x.name)
  }, signal);
  const fit = fitPath(a.ordner);
  if (!fit) throw new Error("Unbekannter Ordner");
  const prev = res.pfad.join("/");
  Object.assign(res, {
    pfad: fit, absender: a.absender.trim() || res.absender, art: a.dokumentart.trim() || res.art,
    datum: /^\d{4}-\d{2}-\d{2}$/.test(a.datum) && a.datum <= today() ? a.datum : res.datum,
    conf: a.konfidenz, low: a.konfidenz === "niedrig" || fit[0] === EINGANG, source: "ki", begruendung: String(a.begruendung || "").slice(0, 240)
  });
  res.reason = res.low ? "Auch die KI ist sich nicht sicher." : "";
  if (prev !== fit.join("/") && prev !== EINGANG) res.alts = [prev, ...res.alts.filter(x => x !== prev && x !== fit.join("/"))];
}
export async function analyzeDoc(d, signal, progress) {
  let failed = false;
  if (!d.ocr) {
    try { d.ocr = await extractText(d, signal, progress); }
    catch (e) { if (e?.code === "cancelled") throw e; console.warn("Texterkennung", e); failed = true; }
  }
  const o = d.ocr || { text: "", lines: [] };
  const rules = classify(store.data.regeln, o.text, { lines: o.lines, paths: store.folderPathsNoInbox(), captured: d.captured });
  const res = makeRes(d, rules, { reason: failed ? "Die Texterkennung hat nicht geklappt." : "" });
  if (aiEnabled()) {
    if (d.ocr === null) d.ocr = { text: "", lines: [] };
    S.busyText = S.batchLabel + "KI wird gefragt …"; S.progress = null; render();
    try { await withAi(d, res, rules, signal); }
    catch (e) { if (signal?.aborted) throw Object.assign(new Error("Abgebrochen"), { code: "cancelled" }); console.warn("KI", e?.message); res.aiNote = AI_NOTE; }
    if (failed) d.ocr = null;
  }
  res.alts = res.alts.slice(0, 2);
  d.res = res; updateName(d);
}
export let abortCtl = null;
export async function analyzeAll() {
  const todo = S.docs.filter(d => !d.res && d.status !== "done");
  if (!todo.length) return afterAnalyze();
  S.err = null; S.progress = null; abortCtl = new AbortController();
  go("analyze", "Text wird gelesen …");
  try {
    if (signedIn() && navigator.onLine) {
      S.busyText = "Ordner werden geladen …"; render();
      const run = store.refreshIndex().catch(() => {});
      if (!store.data.indexReady) await run;
    }
    for (let i = 0; i < todo.length; i++) {
      S.batchLabel = todo.length > 1 ? `Dokument ${i + 1} von ${todo.length}. ` : "";
      S.busyText = S.batchLabel + "Text wird gelesen …"; S.progress = 0; render();
      const d = todo[i];
      await analyzeDoc(d, abortCtl.signal, p => {
        S.progress = p;
        const bar = document.querySelector(".bar i"); if (bar) bar.style.width = Math.round(p * 100) + "%";
      });
      if (abortCtl.signal.aborted) return go("home");
      d.status = "open"; persist(d);
    }
    S.batchLabel = ""; S.progress = null;
    afterAnalyze();
  } catch (e) {
    S.batchLabel = ""; S.progress = null;
    if (e?.code === "cancelled") return go("home");
    S.err = { text: "Etwas ist schiefgelaufen: " + String(e.message || e).slice(0, 160), retry: analyzeAll, back: "home" }; go("error");
  }
}
function afterAnalyze() {
  if (S.docs.length === 1) { S.ri = 0; S.backTo = "home"; go("review"); } else go("overview");
}
