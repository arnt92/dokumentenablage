/* Kleiner Microsoft-Graph-Client für OneDrive (nur fetch). */
import { getToken } from "./auth.js";
import { numbered } from "./names.js";
import { quickXorOfBlob } from "./hash.js";

const BASE = "https://graph.microsoft.com/v1.0";
export const SIMPLE_LIMIT = 4 * 1024 * 1024;
const CHUNK = 16 * 320 * 1024;   // Blöcke müssen Vielfache von 320 KiB sein
const WAITS = [2000, 5000, 10000];
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class GraphError extends Error {
  constructor(status, code, message, retryAfter) { super(message || code || "Fehler " + status); this.status = status; this.code = code; this.retryAfter = retryAfter; }
}
export const isTransient = e => e instanceof GraphError ? e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500 : e?.code === "network";

async function rawFetch(url, opts, timeout = 90000) {
  if (!navigator.onLine) throw new GraphError(0, "offline", "Keine Internetverbindung.");
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
  try { return await fetch(url, { ...opts, signal: ctl.signal, cache: "no-store" }); }
  catch (e) { throw new GraphError(0, ctl.signal.aborted ? "timeout" : "network", ctl.signal.aborted ? "Zeitüberschreitung" : "Netzwerkfehler"); }
  finally { clearTimeout(t); }
}
async function toError(res) {
  let code = "", msg = "";
  try { const j = await res.json(); code = j.error?.code || ""; msg = j.error?.message || ""; } catch {}
  return new GraphError(res.status, code, msg, +res.headers.get("Retry-After") || 0);
}
/* Ein Aufruf. Nur graph.microsoft.com bekommt das Zugriffstoken. */
export async function call(path, { method = "GET", headers = {}, body, json, timeout } = {}) {
  const url = path.startsWith("http") ? path : BASE + path;
  const send = async force => {
    const h = { ...headers };
    if (new URL(url).hostname === "graph.microsoft.com") h.Authorization = "Bearer " + await getToken(force);
    if (json !== undefined) h["Content-Type"] = "application/json";
    return rawFetch(url, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : body }, timeout);
  };
  let res = await send(false);
  if (res.status === 401) res = await send(true);
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
/* Bis zu 3 Wiederholungen bei vorübergehenden Fehlern. before() darf "schon angekommen" melden. */
export async function withRetry(fn, { before, onRetry } = {}) {
  for (let a = 0; ; a++) {
    try { return await fn(a); }
    catch (e) {
      if (a >= WAITS.length || !isTransient(e) || !navigator.onLine) throw e;
      if (onRetry) onRetry(a);
      await sleep(Math.max(WAITS[a], Math.min(30, e.retryAfter || 0) * 1000));
      if (before) { const r = await before(e, a); if (r !== undefined) return r; }
    }
  }
}
const get = path => withRetry(() => call(path));

export const encodePath = p => String(p).split("/").filter(Boolean).map(encodeURIComponent).join("/");
export async function itemByPath(path) {
  const p = encodePath(path);
  try { return await get(p ? `/me/drive/root:/${p}` : "/me/drive/root"); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
export async function item(id) {
  try { return await get(`/me/drive/items/${encodeURIComponent(id)}`); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
export async function children(id) {
  const out = [];
  let url = `/me/drive/items/${encodeURIComponent(id)}/children?$top=200`;
  while (url) { const r = await get(url); out.push(...r.value); url = r["@odata.nextLink"]; }
  return out;
}
/* Änderungen unterhalb eines Ordners. Ohne deltaLink: alles. */
export async function delta(folderId, deltaLink) {
  const items = [];
  let url = deltaLink || `/me/drive/items/${encodeURIComponent(folderId)}/delta?$select=id,name,size,file,folder,parentReference,deleted`;
  for (;;) {
    const r = await get(url);
    items.push(...r.value);
    if (r["@odata.nextLink"]) url = r["@odata.nextLink"];
    else return { items, deltaLink: r["@odata.deltaLink"] || "" };
  }
}
const isConflict = e => e.status === 409 || e.code === "nameAlreadyExists";

/* Unterordner holen oder anlegen. Vorhandener Ordner wird übernommen. */
export async function ensureChildFolder(parentId, name) {
  const find = async () => (await children(parentId)).find(c => c.folder && c.name.toLowerCase() === name.toLowerCase());
  let f = await find();
  if (f) return { item: f, created: false };
  try {
    f = await withRetry(() => call(`/me/drive/items/${encodeURIComponent(parentId)}/children`, { method: "POST", json: { name, folder: {}, "@microsoft.graph.conflictBehavior": "fail" } }));
    return { item: f, created: true };
  } catch (e) {
    if (!isConflict(e)) throw e;
    f = await find();
    if (!f) throw e;
    return { item: f, created: false };
  }
}
export async function download(id) {
  const it = await get(`/me/drive/items/${encodeURIComponent(id)}`);
  const url = it["@microsoft.graph.downloadUrl"];
  if (!url) throw new GraphError(404, "noDownload", "Datei kann nicht geladen werden.");
  return withRetry(async () => { const r = await rawFetch(url, {}); if (!r.ok) throw await toError(r); return r.blob(); });
}
const childPath = (parentId, name) => `/me/drive/items/${encodeURIComponent(parentId)}:/${encodeURIComponent(name)}:`;

/* Ein Upload-Versuch; bricht bei Namenskonflikt ab. */
async function uploadOnce(parentId, name, blob) {
  if (blob.size <= SIMPLE_LIMIT) {
    return call(`${childPath(parentId, name)}/content?@microsoft.graph.conflictBehavior=fail`, { method: "PUT", headers: { "Content-Type": blob.type || "application/octet-stream" }, body: blob });
  }
  const s = await call(`${childPath(parentId, name)}/createUploadSession`, { method: "POST", json: { item: { "@microsoft.graph.conflictBehavior": "fail" } } });
  let result = null;
  for (let o = 0; o < blob.size; o += CHUNK) {
    const end = Math.min(blob.size, o + CHUNK);
    result = await withRetry(async () => {
      const r = await rawFetch(s.uploadUrl, { method: "PUT", headers: { "Content-Range": `bytes ${o}-${end - 1}/${blob.size}` }, body: blob.slice(o, end) });
      if (!r.ok && r.status !== 416) throw await toError(r);
      return r.status === 416 ? null : r.json().catch(() => null);
    });
  }
  if (!result?.id) throw new GraphError(0, "network", "Upload unvollständig.");
  return result;
}
/* Unter dem Wunschnamen ablegen; ist er belegt: " (2)", " (3)" ...
   Vor jedem neuen Versuch wird geprüft, ob die Datei schon angekommen ist. */
export async function upload(parentId, wanted, blob, { onRetry } = {}) {
  const hash = await quickXorOfBlob(blob);
  const same = c => c.file && c.size === blob.size && c.file.hashes?.quickXorHash === hash;
  for (let n = 1; n <= 30; n++) {
    const name = numbered(wanted, n);
    const arrived = async () => (await children(parentId).catch(() => [])).find(c => c.name.toLowerCase() === name.toLowerCase() && same(c));
    let attempted = false;
    try {
      return await withRetry(async () => { attempted = true; return uploadOnce(parentId, name, blob); }, { before: arrived, onRetry });
    } catch (e) {
      if (!isConflict(e)) throw e;
      if (attempted) { const a = await arrived(); if (a) return a; }
    }
  }
  throw new GraphError(409, "nameAlreadyExists", "Kein freier Dateiname.");
}
/* Verschieben und umbenennen. Mit eTag nur, wenn die Datei seither unverändert ist (sonst 412). */
export async function move(id, parentId, wanted, eTag) {
  for (let n = 1; n <= 30; n++) {
    const name = numbered(wanted, n);
    try {
      return await withRetry(() => call(`/me/drive/items/${encodeURIComponent(id)}?@microsoft.graph.conflictBehavior=fail`, { method: "PATCH", headers: eTag ? { "If-Match": eTag } : {}, json: { parentReference: { id: parentId }, name } }));
    } catch (e) { if (!isConflict(e)) throw e; }
  }
  throw new GraphError(409, "nameAlreadyExists", "Kein freier Dateiname.");
}
/* In den Papierkorb von OneDrive */
export const remove = id => withRetry(() => call(`/me/drive/items/${encodeURIComponent(id)}`, { method: "DELETE" }));
