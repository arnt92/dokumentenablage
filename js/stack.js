/* Stapel (noch nicht abgelegte Dokumente) und lokaler Zwischenspeicher in IndexedDB. */
let dbp = null;
function open() {
  return dbp || (dbp = new Promise(res => {
    try {
      const r = indexedDB.open("dokumentenablage", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("docs", { keyPath: "id" }); r.result.createObjectStore("kv"); };
      r.onsuccess = () => res(r.result); r.onerror = r.onblocked = () => res(null);
    } catch { res(null); }
  }));
}
async function tx(store, mode, fn) {
  const db = await open(); if (!db) return null;
  return new Promise(res => {
    try {
      const t = db.transaction(store, mode), req = fn(t.objectStore(store));
      t.oncomplete = () => res(req ? req.result : true); t.onerror = t.onabort = () => res(null);
    } catch { res(null); }
  });
}
export const kvGet = k => tx("kv", "readonly", s => s.get(k));
export const kvSet = (k, v) => tx("kv", "readwrite", s => s.put(v, k));

export const newId = () => "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const stored = d => ({ ...d, pages: d.pages.map(({ url, ...p }) => p) });
export const persist = d => tx("docs", "readwrite", s => s.put(stored(d)));
export const unpersist = d => tx("docs", "readwrite", s => s.delete(d.id));
export async function restore() {
  const all = (await tx("docs", "readonly", s => s.getAll())) || [];
  return all.sort((a, b) => a.order - b.order).filter(d => d.pages?.length).map(d => ({ ...d, pages: d.pages.map(p => ({ ...p, url: URL.createObjectURL(p.blob) })) }));
}
