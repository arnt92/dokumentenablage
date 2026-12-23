/* Gemeinsame App-Daten in OneDrive unter /Apps/Dokumentenablage (regeln.json, index.json),
   mit lokaler Kopie für den Betrieb ohne Netz. */
import * as graph from "./graph.js";
import { signedIn } from "./auth.js";
import { emptyRegeln, normalizeRegeln, mergeRegeln, EINGANG } from "./rules.js";
import * as fi from "./fileindex.js";
import { kvGet, kvSet } from "./stack.js";
import { ls } from "./settings.js";

const DIR = "Apps/Dokumentenablage";
export const data = { regeln: emptyRegeln(), index: fi.emptyIndex(), indexReady: false, regelnError: "", indexError: "", indexBusy: false, root: null };

async function appDir() {
  let parent = (await graph.itemByPath(""));
  for (const seg of DIR.split("/")) parent = (await graph.ensureChildFolder(parent.id, seg)).item;
  return parent;
}
async function readJson(name) {
  const it = await graph.itemByPath(`${DIR}/${name}`);
  if (!it) return null;
  const blob = await graph.download(it.id);
  let json;
  try { json = JSON.parse((await blob.text()).replace(/^\uFEFF/, "")); }
  catch { throw new Error(`${name} in OneDrive ist kein gültiges JSON und wird nicht überschrieben.`); }
  return { json, id: it.id, eTag: it.eTag };
}
/* Schreibt nur, wenn die Datei seit dem Lesen unverändert ist (If-Match). */
async function writeJson(name, obj, remote) {
  const blob = new Blob([JSON.stringify(obj, null, 1)], { type: "application/json" });
  if (!remote) { const dir = await appDir(); return graph.call(`/me/drive/items/${dir.id}:/${name}:/content?@microsoft.graph.conflictBehavior=fail`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: blob }); }
  return graph.call(`/me/drive/items/${remote.id}/content`, { method: "PUT", headers: { "Content-Type": "application/json", "If-Match": remote.eTag }, body: blob });
}
const conflict = e => e.status === 412 || e.status === 409;

/* ---------- Regeln ---------- */
export function loadLocalRegeln() { data.regeln = normalizeRegeln(ls.get("regeln", null) || emptyRegeln()); }
const hasContent = r => r.absender.length || Object.keys(r.dokumentarten).length || r.ordnerHinweise.length || Object.keys(r.geloescht).length;
let regelnChain = Promise.resolve(), generation = 0;
export function syncRegeln() { return regelnChain = regelnChain.then(doSyncRegeln, doSyncRegeln); }
async function doSyncRegeln() {
  if (!signedIn() || !navigator.onLine) return;
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const remote = await readJson("regeln.json");
      const dirty = ls.get("regelnDirty", false);
      const next = remote ? (dirty ? mergeRegeln(data.regeln, remote.json) : normalizeRegeln(remote.json)) : data.regeln;
      data.regeln = next; ls.set("regeln", next);
      const gen = generation;
      if (!remote) await appDir();
      if (remote ? !dirty : !hasContent(next)) break;
      try { await writeJson("regeln.json", next, remote); }
      catch (e) { if (conflict(e) && attempt < 3) continue; throw e; }
      if (gen !== generation) continue;   // inzwischen lokal geändert: noch einmal
      break;
    }
    ls.set("regelnDirty", false); data.regelnError = "";
  } catch (e) { data.regelnError = e.message || String(e); }
}
export function setRegeln(regeln) {
  data.regeln = normalizeRegeln(regeln); generation++;
  ls.set("regeln", data.regeln); ls.set("regelnDirty", true);
  return syncRegeln();
}

/* ---------- Dokumentenwurzel und Index ---------- */
export async function loadLocalIndex() {
  const st = await kvGet("index");
  if (st && st.items && st.rootPath === ls.get("rootPath", "/00_Dokumente_")) { data.index = st; data.indexReady = !!st.at; }
}
const saveLocalIndex = () => kvSet("index", data.index);

export async function rootItem() {
  const path = ls.get("rootPath", "/00_Dokumente_");
  if (data.root && data.root.path === path) return data.root;
  const it = await graph.itemByPath(path);
  if (!it || !it.folder) throw Object.assign(new Error(`Der Ordner „${path}“ wurde in OneDrive nicht gefunden. Bitte in den Einstellungen prüfen.`), { code: "noRoot" });
  return (data.root = { path, id: it.id });
}
/* Fallback, falls delta für den Ordner nicht geht: Ordner für Ordner lesen */
async function fullWalk(rootId) {
  const out = [], queue = [rootId];
  while (queue.length) for (const c of await graph.children(queue.shift())) { out.push({ ...c, parentReference: { id: c.parentReference?.id } }); if (c.folder) queue.push(c.id); }
  return out;
}
let indexRun = null;
export function refreshIndex({ full = false } = {}) {
  if (indexRun) return indexRun;
  indexRun = doRefresh(full).finally(() => { indexRun = null; data.indexBusy = false; });
  data.indexBusy = true;
  return indexRun;
}
async function doRefresh(full) {
  try {
    const root = await rootItem();
    let idx = data.index.rootId === root.id ? data.index : null, remote = null;
    try {
      remote = await readJson("index.json");
      if (remote && remote.json.rootId === root.id && (!idx || (remote.json.at || 0) > (idx.at || 0))) idx = remote.json;
    } catch {}
    const before = JSON.stringify(idx?.items || null);
    if (!idx || full) idx = { ...fi.emptyIndex(root.id), items: {} , sha: idx?.items };
    const oldItems = idx.sha || {}; delete idx.sha;
    let res;
    try {
      try { res = await graph.delta(root.id, idx.deltaLink); }
      catch (e) {
        if (!idx.deltaLink || (e.status !== 410 && e.status !== 404 && e.status !== 400)) throw e;
        idx = fi.emptyIndex(root.id); res = await graph.delta(root.id);   // deltaLink abgelaufen: Neuscan
      }
    } catch (e) {
      if (![400, 405, 501].includes(e.status)) throw e;
      idx = fi.emptyIndex(root.id); res = { items: await fullWalk(root.id), deltaLink: "" };
    }
    idx = fi.applyDelta(idx, res.items);
    for (const [id, it] of Object.entries(idx.items)) { const o = oldItems[id]; if (o && o[5] && o[2] === it[2] && o[3] === it[3]) it[5] = o[5]; }
    idx.deltaLink = res.deltaLink; idx.at = Date.now(); idx.rootPath = root.path;
    data.index = idx; data.indexReady = true; data.indexError = "";
    await saveLocalIndex();
    if (!remote || before !== JSON.stringify(idx.items)) await saveRemoteIndex(remote);
  } catch (e) { data.indexError = e.message || String(e); throw e; }
}
async function saveRemoteIndex(remote) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { if (remote === undefined) remote = await readJson("index.json"); await writeJson("index.json", data.index, remote); return; }
    catch (e) {
      if (!conflict(e)) return;   // der Index ist nur ein Zwischenspeicher
      try {
        remote = await readJson("index.json");
        for (const [id, it] of Object.entries(data.index.items)) { const o = remote?.json.items?.[id]; if (!it[5] && o && o[2] === it[2] && o[3] === it[3]) it[5] = o[5]; }
      } catch { return; }
    }
  }
}
let saveTimer = null;
export function indexChanged() {
  saveLocalIndex();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (signedIn() && navigator.onLine) saveRemoteIndex(undefined); }, 1500);
}
/* Neu abgelegte oder verschobene Datei sofort eintragen */
export function indexPut(item, parentId, sha) {
  if (!data.indexReady || !item?.id) return;
  data.index = fi.applyDelta(data.index, [{ id: item.id, name: item.name, size: item.size, file: item.file || {}, parentReference: { id: parentId } }]);
  if (sha && data.index.items[item.id]) data.index.items[item.id][5] = sha;
  indexChanged();
}
export function indexRemove(id) { delete data.index.items[id]; indexChanged(); }

export const tree = () => fi.tree(data.index);
export const folderPaths = () => fi.paths(tree());
export const folderPathsNoInbox = () => folderPaths().filter(p => p.split("/")[0] !== EINGANG);
