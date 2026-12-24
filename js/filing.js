/* Ablegen: Rückfragen, Duplikatprüfung, Ordner anlegen, Hochladen oder Verschieben, Lernen. */
import { S, go, render, sheet, toast, sleep } from "./ui.js";
import * as store from "./store.js";
import * as graph from "./graph.js";
import * as fi from "./fileindex.js";
import { signedIn, expired, login, AuthNeeded } from "./auth.js";
import { ls, rootPath } from "./settings.js";
import { quickXorOfBlob, sha256 } from "./hash.js";
import { safeName, cleanName, normName } from "./names.js";
import { learn, suggestFeatures, EINGANG } from "./rules.js";
import { buildPdf } from "./pdfutil.js";
import { persist } from "./stack.js";
import { findContentDup, dupCard } from "./dupcheck.js";
import { extOf, loadEingang, dropDoc } from "./intake.js";

export function errText(e) {
  if (e?.code === "auth") return expired() ? "Anmeldung abgelaufen. Bitte „Neu anmelden“ tippen und danach „Nochmal“." : "Nicht bei Microsoft angemeldet. Bitte anmelden und noch einmal versuchen.";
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
/* same = bytegleich vorhanden | ask = nicht prüfbar, vielleicht dasselbe | none (mit cands für den Inhaltsvergleich) */
export async function checkDup({ targetId, targetPath, blob, selfId }) {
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
  return { kind: "none", cands: [...cands.values()] };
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
      S.busyText = S.batchLabel + "Prüfe, ob die Datei noch im Eingang liegt …"; render();
      if (!await inboxFresh(d)) return gone(d);
      blob = d.file;
    } else if (d.kind === "pdf") blob = d.file;
    else { S.busyText = S.batchLabel + "PDF wird erstellt …"; render(); blob = d.pdfBlob = d.pdfBlob && d.err ? d.pdfBlob : await buildPdf(d.pages); }
    wanted = safeName(cleanName(R.name, R.datum, ext));

    S.busyText = S.batchLabel + "Prüfe, ob die Datei schon vorhanden ist …"; render();
    const dup = await checkDup({ targetId: (await folderByPath(R.pfad))?.id, targetPath: pfad, blob, selfId: d.eid });
    let note = "", replace = null;
    if (dup.kind === "same") {
      if (d.err && dup.file.path === pfad && normName(dup.file.name) === normName(wanted) && d.src !== "eingang") return done(d, dup.file, "");   // war beim letzten Versuch schon angekommen
      if (d.src === "eingang") {
        if (await trashInboxDup(d, dup.file)) markDup(d, dup.file, "Doppelt – aus Eingang in den Papierkorb gelegt");
        else { d.status = "stay"; d.doneInfo = { pfad: R.pfad, name: d.origName, note: "Doppelt, aber nicht gelöscht (Sicherheitsprüfung)." }; }
      } else markDup(d, dup.file, `Schon vorhanden in „${dup.file.path}“ – übersprungen`);
      return;
    }
    if (dup.kind === "ask") {
      const a = await askDup(dup.file);
      if (!a) return cancelled(d);   // Abbrechen: nichts verwerfen
      if (a !== "alt") {
        if (d.src === "eingang") { d.status = "stay"; d.doneInfo = { pfad: R.pfad, name: d.origName, note: "Wahrscheinlich schon vorhanden. Die Datei bleibt im Eingang." }; }
        else markDup(d, dup.file, `Schon vorhanden in „${dup.file.path}“ – übersprungen`);
        return;
      }
      note = "Trotzdem abgelegt";
    } else {
      S.busyText = S.batchLabel + "Prüfe, ob das schon abgelegt ist …"; render();
      const hit = await findContentDup({ cands: dup.cands, name: wanted, targetPath: pfad, selfId: d.eid, ocr: d.ocr, meta: { absender: R.absender, datum: R.datum, art: R.art } });
      if (hit) {
        const choice = await askContentDup(d, hit);
        if (hit.thumb) URL.revokeObjectURL(hit.thumb);
        if (choice === "skip") return skipDup(d, hit);
        if (!choice) return cancelled(d);
        if (choice === "replace") replace = hit.file; else note = "Trotzdem abgelegt";
      }
    }
    let live = null;
    if (d.src === "eingang" && !(live = await inboxFresh(d))) return gone(d);   // unmittelbar vor dem Verschieben noch einmal
    const target = await ensureFolders(R.pfad);
    S.busyText = S.batchLabel + (d.src === "eingang" ? "Wird verschoben …" : "Wird in OneDrive abgelegt …"); render();
    let item;
    if (d.src === "eingang") {
      try { item = await graph.move(d.eid, target, wanted, live.eTag); }   // nur, wenn die Datei seither unverändert ist
      catch (e) {
        if (e?.status !== 412 && e?.status !== 404) throw e;
        const now = await graph.item(d.eid);   // Antwort verloren, aber schon verschoben?
        if (!now || now.parentReference?.id !== target || normName(now.name) !== normName(wanted)) return gone(d);
        item = now;
      }
    } else item = await graph.upload(target, wanted, blob, { onRetry: () => { S.busyText = S.batchLabel + "Neuer Versuch …"; render(); } });
    store.indexPut(item, target);
    if (replace) ({ item, note } = await removeReplaced(replace, item, target, wanted));
    if (item.name !== wanted && !replace) note = (note ? note + " als " + item.name : "Gleicher Name, anderer Inhalt – als " + item.name + " abgelegt");
    if (d.src === "eingang") unmarkInbox(d.eid);
    done(d, item, note);
  } catch (e) { d.status = "fail"; d.err = errText(e); d.errRaw = errRaw(e); d.needsLogin = e?.code === "auth"; }
  finally { persist({ ...d, pdfBlob: undefined }); }
}
function cancelled(d) { d.status = "fail"; d.err = "Abgebrochen – nicht abgelegt. Das Dokument bleibt im Stapel."; d.errRaw = null; d.needsLogin = false; }
/* Liegt die Datei noch unverändert im Eingang? Immer frisch aus OneDrive, nie aus dem Stapel geglaubt.
   Liefert die aktuelle Datei (mit eTag) oder null. */
async function inboxFresh(d) {
  const live = await graph.item(d.eid);
  if (!live || live.deleted || !live.file) return null;
  const inbox = d.eparent || S.eingang?.id || (await folderByPath([EINGANG]))?.id;
  if (!inbox || live.parentReference?.id !== inbox) return null;
  if (d.size != null && live.size !== d.size) return null;
  if (d.ctag && live.cTag) { if (live.cTag !== d.ctag) return null; }
  else if (d.emod && live.lastModifiedDateTime && live.lastModifiedDateTime !== d.emod) return null;
  return live;
}
/* Nicht mehr im Eingang: nichts anfassen, nur aus dem Stapel nehmen */
function gone(d) {
  unmarkInbox(d.eid);
  d.status = "gone"; d.err = null; d.errRaw = null;
  d.doneInfo = { pfad: d.res.pfad, name: d.origName, note: "Die Datei liegt nicht mehr im Eingang (inzwischen anderswo einsortiert, geändert oder gelöscht). Es wurde nichts verändert." };
}
/* Hinweiskarte; "Ersetzen" und "Verwerfen" werden noch einmal nachgefragt */
async function askContentDup(d, hit) {
  const title = S.docs.length > 1 ? `Dokument ${S.docs.indexOf(d) + 1}: Schon vorhanden?` : "Schon vorhanden?";
  for (;;) {
    const choice = await dupCard(hit, { inbox: d.src === "eingang", title });
    if (choice === "skip" && d.src !== "eingang") {
      if (await sheet({ title: "Nicht ablegen?", text: "Das Dokument wird aus dem Stapel verworfen. Die vorhandene Datei bleibt, wie sie ist.", ok: "Verwerfen" }) !== "ok") continue;
    }
    if (choice === "replace") {
      if (await sheet({ title: "Vorhandene ersetzen?", text: `„${hit.file.path}/${hit.file.name}“ wird in den OneDrive-Papierkorb gelegt, das neue Dokument wird abgelegt.`, ok: "Ersetzen" }) !== "ok") continue;
    }
    return choice;
  }
}
/* Nichts ablegen. Im Eingang bleibt die Datei und wird gemerkt. */
function skipDup(d, hit) {
  const where = `${hit.file.path}/${hit.file.name}`;
  if (d.src === "eingang") {
    ls.set("eingangMarks", { ...ls.get("eingangMarks", {}), [d.eid]: where });
    d.status = "stay"; d.err = null;
    d.doneInfo = { pfad: d.res.pfad, name: d.origName, note: `Liegt vermutlich schon ab: ${where}. Die Datei bleibt im Eingang.` };
  } else {
    markDup(d, hit.file, "Nicht abgelegt – liegt vermutlich schon ab");
    d.doneInfo.skipped = true;
  }
}
export function unmarkInbox(id) {
  const marks = ls.get("eingangMarks", {});
  if (marks[id]) { delete marks[id]; ls.set("eingangMarks", marks); }
}
/* Erst wenn das neue Dokument liegt, kommt das alte in den Papierkorb. War der Name durch das alte belegt,
   bekommt das neue ihn danach. Fehler hier machen das Ablegen nicht ungeschehen. */
async function removeReplaced(old, item, target, wanted) {
  let note = `Vorhandene ersetzt: „${old.name}“ liegt im OneDrive-Papierkorb`;
  try {
    const live = await graph.item(old.id);
    if (live && !live.deleted) {
      const q = live.file?.hashes?.quickXorHash;
      if (live.id === item.id || !live.file || live.size !== old.size || (q && old.q && q !== old.q)) return { item, note: "Neu abgelegt. Die alte Datei hat sich inzwischen geändert und wurde nicht gelöscht." };
      await graph.remove(old.id);
    }
    store.indexRemove(old.id);
  } catch (e) { console.warn("Ersetzen", e); return { item, note: `Neu abgelegt, aber „${old.name}“ konnte nicht gelöscht werden.` }; }
  if (item.name !== wanted) {
    try { item = await graph.move(item.id, target, wanted); store.indexPut(item, target); } catch (e) { console.warn("Umbenennen", e); }
  }
  return { item, note };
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
  /* iPhone: Anmeldung per Weiterleitung lädt die App neu. Danach geht es in der Zusammenfassung weiter („Nochmal“). */
  try { if (S.screen === "summary") sessionStorage.setItem("da_resume", JSON.stringify({ screen: "summary", ids: S.sumIds })); } catch {}
  try {
    if (await login()) { sessionStorage.removeItem("da_resume"); toast("Angemeldet"); S.authError = ""; const { syncAll } = await import("./main.js"); syncAll(); render(); }
  } catch (e) {
    sessionStorage.removeItem("da_resume");
    if (e && e.code === "forbidden") { S.authError = e.message; render(); }
    toast("Anmeldung nicht geklappt: " + String(e.errorCode || e.message || e).slice(0, 80));
  }
}
/* Fragen vorab, dann der Reihe nach ablegen. Neue Ordner nur nach Ja. */
export async function putDocs(list) {
  const todo = list.filter(d => d.res && !["done", "dup", "gone"].includes(d.status)); if (!todo.length) return;
  if (!navigator.onLine) { toast("Keine Internetverbindung. Die Dokumente bleiben im Stapel."); return; }
  if (!signedIn()) {
    const sh = expired() ? { title: "Anmeldung abgelaufen", text: "Zum Ablegen bitte neu bei Microsoft anmelden. Der Stapel bleibt erhalten.", ok: "Neu anmelden" }
      : { title: "Nicht angemeldet", text: "Zum Ablegen bitte bei Microsoft anmelden. Der Stapel bleibt erhalten.", ok: "Anmelden" };
    if (await sheet(sh) === "ok") await doLogin();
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
export const FINISHED = ["done", "stay", "dup", "gone"];
export function leaveSummary() {
  S.docs.filter(d => FINISHED.includes(d.status)).forEach(dropDoc); S.crop = null; go("home"); loadEingang();
}
