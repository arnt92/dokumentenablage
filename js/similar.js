/* Inhaltliche Duplikatsuche (ohne DOM und Netz): Kandidaten aus dem Datei-Index nach Datum und Name,
   Textvergleich und Gesamturteil. Ein neues Foto ist nie bytegleich mit dem alten Scan. */
import { fold, findSender, findIbans, findDomains, EINGANG } from "./rules.js";
import { metaMatch, normName, splitExt } from "./names.js";

export const MAX_CANDIDATES = 3;
const DOC_FILE = /\.(pdf|jpe?g|png|webp|gif|heic|heif)$/i;
const squash = s => fold(s).replace(/[^\p{L}\p{N}]/gu, "");
/* Wörter, die allein keinen Absender ausmachen */
const GENERIC = new Set(["gmbh", "bank", "versicherung", "versicherungen", "service", "services", "deutschland", "group", "gruppe", "holding", "stadt", "amt", "praxis", "dr"].map(fold));
const tokens = s => fold(s).split(/[^\p{L}\p{N}]+/u).filter(t => t.length >= 4 && !GENERIC.has(t));

/* Steht das Datum JJJJ-MM-TT irgendwo im Namen? Auch TT.MM.JJJJ, TT.MM.JJ und JJJJMMTT. */
export function nameHasDate(name, datum) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(datum || "");
  if (!m) return false;
  const [, y, mo, d] = m;
  return new RegExp(`(?<!\\d)(?:${y}-${mo}-${d}|${y}${mo}${d}|0?${+d}\\.0?${+mo}\\.(?:${y}|${y.slice(2)}))(?!\\d)`).test(String(name || ""));
}

/* Alle bekannten Schreibweisen eines Absenders laut regeln.json */
export function senderAliases(regeln, absender) {
  if (!absender) return [];
  const a = squash(absender);
  const rules = regeln?.absender || [];
  const rule = findSender(regeln || {}, absender) || rules.find(r => [...(r.erkennung?.eines || []), ...[].concat(r.alias || [], r.aliase || [])].some(w => squash(w) === a));
  const out = [absender];
  if (rule) {
    out.push(rule.name, ...[].concat(rule.alias || [], rule.aliase || []));
    for (const w of rule.erkennung?.eines || []) {
      if (/\d/.test(w)) continue;   // Kunden- und Vertragsnummern sind keine Namen
      const domain = /^([a-z0-9-]+)\.[a-z]{2,}$/i.exec(w);
      out.push(domain ? domain[1] : w);
    }
  }
  return [...new Set(out.filter(x => typeof x === "string" && squash(x).length >= 3))];
}
/* 3 = gleicher Absender, 2 = ein markantes Wort gemeinsam, 0 = nichts */
function senderScore(name, aliases) {
  const stem = splitExt(name)[0], hay = squash(stem), words = new Set(tokens(stem));
  if (aliases.some(a => squash(a).length >= 4 ? hay.includes(squash(a)) : fold(stem).split(/[^\p{L}\p{N}]+/u).includes(squash(a)))) return 3;
  return aliases.some(a => tokens(a).some(t => words.has(t))) ? 2 : 0;
}

/* files: [{id, name, path, ...}] aus dem Index. meta: {datum, absender, art}. Beste zuerst, höchstens max. */
export function rankCandidates(files, { name = "", targetPath = "", meta = {}, regeln, selfId } = {}, max = MAX_CANDIDATES) {
  const aliases = senderAliases(regeln, meta.absender), art = squash(meta.art), target = fold(targetPath);
  const out = [];
  for (const f of files) {
    if (f.id === selfId || String(f.path).split("/")[0] === EINGANG || !DOC_FILE.test(f.name)) continue;
    const sameName = !!name && normName(f.name) === normName(name);
    const dated = nameHasDate(f.name, meta.datum);
    if (!dated && !sameName) continue;
    const sameFolder = fold(f.path) === target;
    const sameArt = !!art && art !== "dokument" && squash(f.name).includes(art);
    const sender = senderScore(f.name, aliases);
    const sameMeta = aliases.some(a => metaMatch(f.name, { ...meta, absender: a }));
    const score = (sameFolder ? 4 : 0) + (sameArt ? 3 : 0) + sender + (sameName ? 3 : 0) + (f.name.startsWith(meta.datum || "–") ? 1 : 0)
      + (f.path.split("/")[0] === targetPath.split("/")[0] ? 1 : 0);
    out.push({ file: f, score, dated, sameFolder, sameArt, sender, sameName, sameMeta });
  }
  return out.sort((a, b) => b.score - a.score || a.file.name.localeCompare(b.file.name, "de")).slice(0, max);
}

/* ---------- Text vergleichen ---------- */
const STOP = new Set(("der die das den dem des ein eine einer eines einem einen und oder nicht mit von vom zu zur zum im in am an auf fur bei aus nach uber unter wir sie ihr ihre ihren ihrem ihrer unser unsere unserem unseren ist sind war wird werden wurde haben hat als auch es sich so wie bitte sehr geehrte geehrter damen herren freundlichen grussen grusse dass das ihnen uns um bis noch nur seite").split(" ").map(fold));
export const words = text => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const grams = w => { const s = new Set(); for (let i = 0; i + 3 <= w.length; i++) s.add(w[i] + " " + w[i + 1] + " " + w[i + 2]); return s; };
export function jaccard(a, b) {
  const x = grams(words(a)), y = grams(words(b));
  if (!x.size || !y.size) return 0;
  let n = 0; for (const g of x) if (y.has(g)) n++;
  return n / (x.size + y.size - n);
}
export function cosine(a, b) {
  const count = t => { const m = new Map(); for (const w of words(t)) if (w.length > 1 && !STOP.has(w)) m.set(w, (m.get(w) || 0) + 1); return m; };
  const x = count(a), y = count(b);
  let dot = 0, nx = 0, ny = 0;
  for (const [w, n] of x) { nx += n * n; dot += n * (y.get(w) || 0); }
  for (const n of y.values()) ny += n * n;
  return nx && ny ? dot / Math.sqrt(nx * ny) : 0;
}
/* Rechnungs-/Belegnummern und Beträge (in Cent) */
export function features(text) {
  const refs = new Set(), amounts = new Set(), t = String(text || "");
  const re = /(?:rechnungs?|beleg|gutschrifts?|bescheid|vorgangs?)[ \t-]*(?:nummer|nr\.?|no\.?)[ \t]*[:#.]?[ \t]*([A-Z]{0,4}[-\/ ]?\d[A-Z0-9\/.\-]{2,24}(?: \d{3,}){0,4})/gi;
  for (const m of t.matchAll(re)) {
    const v = m[1].toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
    if ((v.match(/\d/g) || []).length >= 4) refs.add(v);
  }
  for (const m of t.matchAll(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(?![\d])(?!\s?%)/g)) {
    const cents = Number(m[1].replace(/\./g, "")) * 100 + Number(m[2]);
    if (cents) amounts.add(cents);
  }
  return { refs, amounts, ibans: new Set(findIbans(t).map(x => x.iban)), domains: new Set(findDomains(t)) };
}
const shared = (a, b) => [...a].some(x => b.has(x));
/* level: "hoch" | "mittel" | "unklar" | "verschieden" | null (zu wenig Text) */
export function compareTexts(a, b) {
  const wa = words(a).length, wb = words(b).length;
  if (wa < 12 || wb < 12) return { level: null, jaccard: 0, cosine: 0 };
  const j = jaccard(a, b), c = cosine(a, b), x = features(a), y = features(b);
  const sameRef = shared(x.refs, y.refs), refConflict = x.refs.size > 0 && y.refs.size > 0 && !sameRef;
  /* gleicher Betrag: der größte Betrag der einen Seite kommt auf der anderen vor */
  const max = s => Math.max(...s), both = x.amounts.size > 0 && y.amounts.size > 0;
  const sameAmount = both && (y.amounts.has(max(x.amounts)) || x.amounts.has(max(y.amounts)));
  const amountConflict = both && !sameAmount;
  let level = "unklar";
  const alike = j >= 0.5 || (c >= 0.88 && j >= 0.3), similar = j >= 0.28 || c >= 0.75;
  if (sameRef && sameAmount) level = "hoch";
  else if (refConflict) level = similar && sameAmount ? "mittel" : "verschieden";   // Nummer evtl. falsch gelesen
  else if (amountConflict && !sameRef) level = j >= 0.7 ? "mittel" : j < 0.3 ? "verschieden" : "unklar";
  else if (alike || (similar && sameAmount && shared(x.ibans, y.ibans))) level = "hoch";
  else if (similar || (sameRef && j >= 0.1)) level = "mittel";
  else if (j < 0.08 && c < 0.45 && wa >= 30 && wb >= 30 && !sameRef && !sameAmount) level = "verschieden";
  return { level, jaccard: j, cosine: c };
}

/* Urteil über einen Kandidaten: "hoch" | "mittel" | null (kein Hinweis) */
export function verdict(cand, cmp) {
  if (cmp?.level === "hoch" || cmp?.level === "mittel") return cmp.level;
  if (cmp?.level === "verschieden") return null;
  if (cand.sameName) return "mittel";
  if (cand.dated && ((cand.sameFolder && cand.sameArt) || cand.sameMeta)) return "mittel";
  return null;
}
/* Bester Treffer aus [{...cand, cmp}] */
export function pickHit(results) {
  const rank = { hoch: 2, mittel: 1 };
  return results.map(r => ({ ...r, level: verdict(r, r.cmp) })).filter(r => r.level)
    .sort((a, b) => rank[b.level] - rank[a.level] || (b.cmp?.jaccard || 0) - (a.cmp?.jaccard || 0) || b.score - a.score)[0] || null;
}
