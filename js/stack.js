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
/* Liefert { ok, value } bzw. { ok: false, err } (z. B. QuotaExceededError, wenn der Gerätespeicher voll ist) */
async function tx(store, mode, fn) {
  const db = await open(); if (!db) return { ok: false, err: "NoDatabase" };
  return new Promise(res => {
    try {
      const t = db.transaction(store, mode), req = fn(t.objectStore(store));
      t.oncomplete = () => res({ ok: true, value: req ? req.result : true });
      t.onerror = t.onabort = () => res({ ok: false, err: t.error?.name || req?.error?.name || "Error" });
    } catch (e) { res({ ok: false, err: e?.name || "Error" }); }
  });
}
const value = p => p.then(r => r.ok ? r.value : null);
export const kvGet = k => value(tx("kv", "readonly", s => s.get(k)));
export const kvSet = (k, v) => value(tx("kv", "readwrite", s => s.put(v, k)));

export const newId = () => "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const stored = d => ({ ...d, pages: d.pages.map(({ url, ...p }) => p) });

/* Dokumente, die gerade NICHT auf dem Gerät gesichert sind (id -> Fehler). Die Oberfläche warnt, solange das so ist. */
export const unsaved = new Map();
let listener = () => {};
export const onSaveState = fn => { listener = fn; };
export const saveText = err => /quota/i.test(err || "") || !err
  ? "Gerätespeicher voll – Fotos sind nicht gesichert, bitte zuerst ablegen oder Speicher freimachen."
  : "Der Stapel konnte nicht auf dem Gerät gespeichert werden – Fotos sind nicht gesichert, bitte zuerst ablegen.";
export const saveError = () => unsaved.size ? saveText([...unsaved.values()].find(e => /quota/i.test(e)) || [...unsaved.values()][0]) : "";
/* true = gesichert. Fehler werden nicht verschluckt, sondern gemeldet. */
export async function persist(d) {
  const r = await tx("docs", "readwrite", s => s.put(stored(d)));
  const before = unsaved.size;
  if (r.ok) unsaved.delete(d.id); else { unsaved.set(d.id, r.err); console.warn("Stapel nicht gespeichert", r.err); }
  if (!r.ok || before !== unsaved.size) try { listener(r.ok, r.err); } catch {}
  return r.ok;
}
export async function unpersist(d) {
  const had = unsaved.delete(d.id);
  const r = await tx("docs", "readwrite", s => s.delete(d.id));
  if (had) try { listener(true); } catch {}
  return r.ok;
}
export async function restore() {
  const all = (await value(tx("docs", "readonly", s => s.getAll()))) || [];
  return all.sort((a, b) => a.order - b.order).filter(d => d.pages?.length).map(d => ({ ...d, pages: d.pages.map(p => ({ ...p, url: URL.createObjectURL(p.blob) })) }));
}
