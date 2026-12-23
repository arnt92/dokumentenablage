/* Ablegen: Rückfragen, Duplikatprüfung, Ordner anlegen, Hochladen oder Verschieben, Lernen. */
import { S, go, render, sheet, toast, sleep } from "./ui.js";
import * as store from "./store.js";
import * as graph from "./graph.js";
import * as fi from "./fileindex.js";
import { signedIn, login, AuthNeeded } from "./auth.js";
import { ls, rootPath } from "./settings.js";
import { quickXorOfBlob, sha256 } from "./hash.js";
import { safeName, cleanName, normName, metaMatch } from "./names.js";
import { learn, suggestFeatures, EINGANG } from "./rules.js";
import { buildPdf } from "./pdfutil.js";
import { persist } from "./stack.js";
import { extOf, loadEingang, dropDoc } from "./intake.js";

export function errText(e) {
  if (e?.code === "auth") return "Nicht bei Microsoft angemeldet. Bitte anmelden und noch einmal versuchen.";
  if (e?.code === "noRoot") return e.message;
  if (e?.code === "offline" || !navigator.onLine) return "Keine Internetverbindung. Das Dokument bleibt im Stapel.";
  if (e?.code === "timeout") return "OneDrive hat zu lange nicht geantwortet. Bitte noch einmal versuchen.";
  if (e?.code === "network") return "OneDrive ist gerade nicht erreichbar. Bitte Verbindung prüfen und noch einmal versuchen.";
  if (e?.status === 429) return "Zu viele Anfragen. Bitte kurz warten und noch einmal versuchen.";
  if (e?.status === 507) return "Der OneDrive-Speicher ist voll.";
  if (e?.status === 404) return "Zielordner oder Datei in OneDrive nicht gefunden. Bitte in den Einstellungen die Ordner aktualisieren.";
  if (e?.status === 403) return "OneDrive erlaubt diese Aktion nicht.";
  if (e?.status >= 500) return "OneDrive ist gerade nicht erreichbar oder überlastet. Bitte gleich noch einmal versuchen.";
  return "Etwas ist schiefgelaufen: " + String(e?.message || e).slice(0, 160);
}
const errRaw = e => JSON.stringify({ status: e?.status, code: e?.code, message: String(e?.message || e) }).slice(0, 600);

const topOf = p => String(p).split("/")[0];
/* same = bytegleich vorhanden | ask = vermutlich dasselbe | none */
export async function checkDup({ targetId, targetPath, name, blob, meta, selfId, fresh }) {
  const hash = await quickXorOfBlob(blob), cands = new Map();
  if (store.data.indexReady) for (const f of fi.files(store.data.index)) if (f.id !== selfId && topOf(f.path) !== EINGANG) cands.set(f.id, f);
  if (!store.data.indexReady) S.dupLimited = true;
  if (targetId) for (const c of await graph.children(targetId)) if (c.file && c.id !== selfId) cands.set(c.id, { id: c.id, name: c.name, path: targetPath, size: c.size, q: c.file.hashes?.quickXorHash || "", sha: "" });

  let mySha = null, unsure = null;
  for (const f of cands.values()) {
    if (f.size !== blob.size || (f.q && f.q !== hash)) continue;
    const live = await graph.item(f.id);   // nie nur dem Index glauben
    if (!live || live.deleted || live.size !== blob.size) { store.indexRemove(f.id); continue; }
    const q = live.file?.hashes?.quickXorHash;
    if (q) { if (q === hash) return { kind: "same", file: f }; continue; }
    try {   // ohne Prüfsumme von OneDrive: Inhalt vergleichen
      mySha = mySha || await sha256(blob);
      const other = f.sha || await sha256(await graph.download(f.id));
      if (store.data.index.items[f.id]) { store.data.index.items[f.id][5] = other; store.indexChanged(); }
      if (other === mySha) return { kind: "same", file: f };
    } catch { unsure = f; }
  }
  if (unsure) return { kind: "ask", file: unsure };
  if (fresh) {   // neu gescannte PDFs sind nie bytegleich: nach Name und Inhaltsangaben vergleichen
    const nn = normName(name);
    const hits = [...cands.values()].filter(f => normName(f.name) === nn || metaMatch(f.name, meta)).sort((a, b) => (a.path === targetPath ? 0 : 1) - (b.path === targetPath ? 0 : 1));
    if (hits.length) return { kind: "ask", file: hits[0] };
  }
  return { kind: "none" };
}
const askDup = f => sheet({ title: "Schon vorhanden?", text: `Dieses Dokument gibt es vermutlich schon: „${f.path}“ (${f.name}). Trotzdem ablegen?`, ok: "Überspringen", alt: "Trotzdem ablegen", altLink: true });
function markDup(d, f, note) { d.status = "dup"; d.err = null; d.errRaw = null; d.doneInfo = { pfad: f.path.split("/").filter(Boolean), name: f.name, id: f.id, webUrl: f.webUrl || "", note }; }

async function ensureFolders(segs) {
  let parent = (await store.rootItem()).id;
  for (const seg of segs) {
    S.busyText = S.batchLabel + `Ordner „${seg}“ wird geprüft …`; render();
    const { item, created } = await graph.ensureChildFolder(parent, safeName(seg));
    if (created || !store.data.index.items[item.id]) store.indexPut(item, parent);
    parent = item.id;
  }
  return parent;
}
const folderByPath = segs => graph.itemByPath(rootPath() + "/" + segs.join("/"));
/* Welche Teile des Zielpfads fehlen? Ohne Index wird direkt in OneDrive nachgesehen. */
async function missingFolders(segs) {
  if (store.data.indexReady) return fi.resolve(store.tree(), segs);
  for (let i = segs.length; i > 0; i--) if (await folderByPath(segs.slice(0, i))) return { exact: segs.slice(0, i), missing: segs.slice(i) };
  return { exact: [], missing: segs };
}

/* Merkmale, die beim Ablegen gemerkt werden (ohne die abgewählten) */
export function learnPlan(d) {
  const R = d.res;
  if (!R.absender || R.pfad[0] === EINGANG) return null;
  return { merkmale: suggestFeatures(store.data.regeln, d.ocr?.text || "", R.absender, d.ocr?.lines) };
}
function learnFrom(d) {
  const R = d.res, plan = learnPlan(d);
  if (!plan || R.off.includes("ordner")) return [];
  const merkmale = plan.merkmale.filter(m => !R.off.includes(m.typ + ":" + m.wert));
  const out = learn(store.data.regeln, { absender: R.absender, ordner: R.pfad.join("/"), art: R.art, text: d.ocr?.text || "", merkmale });
  store.setRegeln(out.regeln);
  return out.gemerkt;
}
function remember(pfad, name) {
  S.recent = [{ ts: Date.now(), pfad, name }, ...S.recent].slice(0, 5);
  ls.set("recent", S.recent);
}
function done(d, item, note) {
  const pfad = d.res.pfad;
  let gemerkt = [];
  try { gemerkt = learnFrom(d); } catch (e) { console.warn("Lernen fehlgeschlagen", e); }
  remember(pfad.join("/"), item.name);
  d.status = "done"; d.err = null; d.errRaw = null;
  d.doneInfo = { pfad, name: item.name, id: item.id, note, gemerkt };
}

async function uploadDoc(d) {
  const R = d.res;
  try {
    if (!signedIn()) throw new AuthNeeded();
    const ext = extOf(d), pfad = R.pfad.join("/");
    let blob, wanted;
    if (d.src === "eingang") {
      if (R.pfad[0] === EINGANG) { d.status = "stay"; d.err = null; d.doneInfo = { pfad: R.pfad, name: d.origName }; return; }
      blob = d.file;
    } else if (d.kind === "pdf") blob = d.file;
    else { S.busyText = S.batchLabel + "PDF wird erstellt …"; render(); blob = d.pdfBlob = d.pdfBlob && d.err ? d.pdfBlob : await buildPdf(d.pages); }
    wanted = safeName(cleanName(R.name, R.datum, ext));

    S.busyText = S.batchLabel + "Prüfe, ob die Datei schon vorhanden ist …"; render();
    const fresh = d.kind === "scan";
    const dup = await checkDup({ targetId: (await folderByPath(R.pfad))?.id, targetPath: pfad, name: wanted, blob, fresh, selfId: d.eid, meta: { absender: R.absender, datum: R.datum, art: R.art } });
    let note = "";
    if (dup.kind === "same") {
      if (d.err && dup.file.path === pfad && normName(dup.file.name) === normName(wanted) && d.src !== "eingang") return done(d, dup.file, "");   // war beim letzten Versuch schon angekommen
      if (d.src === "eingang") {
        if (await trashInboxDup(d, dup.file)) markDup(d, dup.file, "Doppelt – aus Eingang in den Papierkorb gelegt");
        else { d.status = "stay"; d.doneInfo = { pfad: R.pfad, name: d.origName, note: "Doppelt, aber nicht gelöscht (Sicherheitsprüfung)." }; }
      } else markDup(d, dup.file, `Schon vorhanden in „${dup.file.path}“ – übersprungen`);
      return;
    }
    if (dup.kind === "ask") {
      if (await askDup(dup.file) !== "alt") {
        if (d.src === "eingang") { d.status = "stay"; d.doneInfo = { pfad: R.pfad, name: d.origName, note: "Wahrscheinlich schon vorhanden. Die Datei bleibt im Eingang." }; }
        else markDup(d, dup.file, `Schon vorhanden in „${dup.file.path}“ – übersprungen`);
        return;
      }
      note = "Trotzdem abgelegt";
    }
    const target = await ensureFolders(R.pfad);
    S.busyText = S.batchLabel + (d.src === "eingang" ? "Wird verschoben …" : "Wird in OneDrive abgelegt …"); render();
    const item = d.src === "eingang"
      ? await graph.move(d.eid, target, wanted)
      : await graph.upload(target, wanted, blob, { onRetry: () => { S.busyText = S.batchLabel + "Neuer Versuch …"; render(); } });
    store.indexPut(item, target);
    if (item.name !== wanted) note = (note ? note + " als " + item.name : "Gleicher Name, anderer Inhalt – als " + item.name + " abgelegt");
    done(d, item, note);
  } catch (e) { d.status = "fail"; d.err = errText(e); d.errRaw = errRaw(e); d.needsLogin = e?.code === "auth"; }
  finally { persist({ ...d, pdfBlob: undefined }); }
}
/* In den Papierkorb kommt NUR die Datei im Eingang, nie die vorhandene, und nur nach Prüfung */
async function trashInboxDup(d, existing) {
  if (!d.eid || !existing || existing.id === d.eid || topOf(existing.path) === EINGANG || !S.eingang?.id) return false;
  const inbox = await graph.children(S.eingang.id);
  const mine = inbox.find(c => c.id === d.eid);
  if (!mine || mine.size !== d.file.size || inbox.some(c => c.id === existing.id)) return false;
  if (mine.file?.hashes?.quickXorHash && mine.file.hashes.quickXorHash !== await quickXorOfBlob(d.file)) return false;
  await graph.remove(d.eid);
  store.indexRemove(d.eid);
  return true;
}

export async function doLogin() {
  try {
    if (await login()) { toast("Angemeldet"); S.authError = ""; const { syncAll } = await import("./main.js"); syncAll(); render(); }
  } catch (e) { toast("Anmeldung nicht geklappt: " + String(e.errorCode || e.message || e).slice(0, 80)); }
}
/* Fragen vorab, dann der Reihe nach ablegen. Neue Ordner nur nach Ja. */
export async function putDocs(list) {
  const todo = list.filter(d => d.res && d.status !== "done" && d.status !== "dup"); if (!todo.length) return;
  if (!navigator.onLine) { toast("Keine Internetverbindung. Die Dokumente bleiben im Stapel."); return; }
  if (!signedIn()) {
    if (await sheet({ title: "Nicht angemeldet", text: "Zum Ablegen bitte bei Microsoft anmelden. Der Stapel bleibt erhalten.", ok: "Anmelden" }) === "ok") await doLogin();
    return;
  }
  const allowed = new Set();
  const prev = S.screen;
  go("busy", "Ordner werden geprüft …");
  await store.refreshIndex().catch(() => {});   // Änderungen anderer Geräte holen
  go(prev);
  for (const d of todo) {
    const R = d.res, key = R.pfad.join("/"), idx = S.docs.indexOf(d) + 1, many = S.docs.length > 1;
    const toReview = () => { S.ri = S.docs.indexOf(d); S.backTo = many ? "overview" : "home"; go("review"); };
    if (d.src === "eingang" && (R.pfad[0] === EINGANG || (R.low && !R.ok))) continue;   // bleibt im Eingang
    if (R.low && !R.ok) {
      const a = await sheet({ title: many ? `Dokument ${idx} ist unsicher` : "Ich bin unsicher", text: `Vorschlag: „${key}“. So ablegen?`, ok: "Ablegen", alt: "Anderen Ordner wählen" });
      if (a === "alt") return toReview(); if (a !== "ok") return; R.ok = true;
    }
    let rs;
    try { rs = await missingFolders(R.pfad); } catch { rs = { exact: [], missing: [] }; }   // Fehler zeigt sich beim Ablegen
    if (rs.missing.length && !allowed.has(key)) {
      const parent = rs.exact.length ? rs.exact.join(" › ") : "OneDrive";
      const a = await sheet({ title: "Neuer Ordner: " + R.pfad.join(" › "), text: `„${rs.missing.join(" › ")}“ wird in „${parent}“ angelegt.` + (many ? ` (Dokument ${idx})` : ""), ok: "Anlegen & ablegen", alt: "Anderen Ordner wählen", altLink: true });
      if (a === "alt") return toReview(); if (a !== "ok") return; allowed.add(key);
    }
  }
  go("upload", "Wird vorbereitet …");
  S.dupLimited = false;
  for (let i = 0; i < todo.length; i++) {
    const d = todo[i];
    S.batchLabel = todo.length > 1 ? `Dokument ${i + 1} von ${todo.length}. ` : "";
    S.busyText = S.batchLabel + "Wird vorbereitet …"; render();
    if (d.src === "eingang" && (d.res.pfad[0] === EINGANG || (d.res.low && !d.res.ok))) { d.status = "stay"; d.doneInfo = { pfad: d.res.pfad, name: d.origName }; persist(d); continue; }
    if (i > 0) await sleep(300);
    await uploadDoc(d);
  }
  S.batchLabel = ""; S.sumIds = todo.map(d => d.id); go("summary");
}
export function leaveSummary() {
  S.docs.filter(d => ["done", "stay", "dup"].includes(d.status)).forEach(dropDoc); S.crop = null; go("home"); loadEingang();
}
