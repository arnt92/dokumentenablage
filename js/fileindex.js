/* Datei-Index über die Dokumentenwurzel (ohne DOM). Eintrag: items[id] = [name, parentId, größe, quickXorHash, istOrdner, sha256] */
import { EINGANG } from "./rules.js";

export const emptyIndex = rootId => ({ version: 1, rootId: rootId || "", at: 0, deltaLink: "", items: {} });

export function applyDelta(index, entries) {
  const items = { ...index.items };
  for (const e of entries) {
    if (e.id === index.rootId) continue;
    if (e.deleted) { delete items[e.id]; continue; }
    const old = items[e.id], q = e.file?.hashes?.quickXorHash || "";
    const keep = old && old[2] === e.size && (!q || old[3] === q);   // Inhalt unverändert: SHA-256 behalten
    items[e.id] = [e.name, e.parentReference?.id || (old && old[1]) || "", e.size || 0, q || (keep ? old[3] : ""), e.folder ? 1 : 0, keep ? old[5] || "" : ""];
  }
  return { ...index, items };
}

/* Pfad eines Eintrags ab der Wurzel (Segmente der übergeordneten Ordner) oder null, wenn er nicht darunter liegt */
function parentsOf(index, id, cache) {
  if (id === index.rootId) return [];
  if (cache.has(id)) return cache.get(id);
  cache.set(id, null);
  const it = index.items[id];
  const up = it ? parentsOf(index, it[1], cache) : null;
  const p = up ? [...up, it[0]] : null;
  cache.set(id, p);
  return p;
}
export function files(index) {
  const cache = new Map(), out = [];
  for (const [id, it] of Object.entries(index.items)) {
    if (it[4]) continue;
    const p = parentsOf(index, it[1], cache);
    if (p) out.push({ id, name: it[0], path: p.join("/"), size: it[2], q: it[3], sha: it[5] || "" });
  }
  return out;
}
/* Ordnerbaum [{n, i, k}] */
export function tree(index) {
  const byParent = new Map();
  for (const [id, it] of Object.entries(index.items)) if (it[4]) { if (!byParent.has(it[1])) byParent.set(it[1], []); byParent.get(it[1]).push({ n: it[0], i: id }); }
  const build = (id, depth) => (byParent.get(id) || []).sort((a, b) => a.n.localeCompare(b.n, "de"))
    .map(f => depth < 5 ? { ...f, k: build(f.i, depth + 1) } : { ...f, k: [] });
  const t = build(index.rootId, 0);
  return [...t.filter(n => n.n !== EINGANG), ...t.filter(n => n.n === EINGANG)];
}
export function paths(nodes, prefix = []) {
  return nodes.flatMap(n => { const p = [...prefix, n.n]; return [p.join("/"), ...paths(n.k || [], p)]; });
}
/* Pfad (Segmentliste) gegen den Baum auflösen: vorhandene Knoten und fehlende Segmente */
export function resolve(nodes, segs) {
  let level = nodes; const chain = []; let i = 0;
  for (; i < segs.length; i++) {
    const f = level.find(n => n.n.toLowerCase() === segs[i].toLowerCase());
    if (!f) break;
    chain.push(f); level = f.k || [];
  }
  return { chain, missing: segs.slice(i), exact: chain.map(n => n.n) };
}
