/* Regel-Engine: erkennt Absender, Dokumentart, Datum und Zielordner aus dem Text eines Dokuments.
   Kommt ohne KI, ohne DOM und ohne Netz aus. Format von regeln.json: docs/regeln.md */
import { isoDate, today, shortFirm, namePart, cleanFolder } from "./names.js";

export const EINGANG = "_Eingang";

export const DEFAULT_ARTEN = {
  "Kontoauszug": ["Kontoauszug", "alter Kontostand", "neuer Kontostand"],
  "Rechnung": ["Rechnung", "Rechnungsnummer", "Rechnungsbetrag"],
  "Mahnung": ["Mahnung", "Zahlungserinnerung"],
  "Bescheid": ["Bescheid", "Rechtsbehelfsbelehrung"],
  "Steuerbescheid": ["Einkommensteuerbescheid", "Bescheid für", "Festsetzung der Einkommensteuer"],
  "Versicherungsschein": ["Versicherungsschein", "Police", "Nachtrag zum Versicherungsschein"],
  "Beitragsrechnung": ["Beitragsrechnung", "Beitragsanpassung"],
  "Vertrag": ["Vertrag", "Vertragsbestätigung", "Vertragsunterlagen"],
  "Kündigung": ["Kündigung", "Kündigungsbestätigung"],
  "Gehaltsabrechnung": ["Entgeltabrechnung", "Gehaltsabrechnung", "Verdienstabrechnung", "Brutto/Netto"],
  "Lohnsteuerbescheinigung": ["Lohnsteuerbescheinigung"],
  "Bescheinigung": ["Bescheinigung", "Zuwendungsbestätigung"],
  "Befund": ["Befund", "Arztbrief", "Diagnose"],
  "Rezept": ["Privatrezept", "Verordnung"],
  "Angebot": ["Angebot", "Kostenvoranschlag"],
  "Lieferschein": ["Lieferschein"],
  "Anleitung": ["Bedienungsanleitung", "Montageanleitung", "Gebrauchsanweisung"],
  "Information": ["Kundeninformation", "Wichtige Informationen"]
};

export const emptyRegeln = () => ({ version: 1, absender: [], dokumentarten: {}, ordnerHinweise: [], geloescht: {} });

/* ---------- Text vereinheitlichen ---------- */
export const fold = s => String(s || "").toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "")
  .replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u").replace(/\s+/g, " ").trim();
/* typische Lesefehler der Texterkennung: 0/O und 1/l/I */
export const confuse = s => s.replace(/0/g, "o").replace(/[1il|!]/g, "l");
const norm = s => confuse(fold(s));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const kwCache = new Map();
function kwRegex(kw) {
  let r = kwCache.get(kw);
  if (r === undefined) {
    const n = norm(kw);
    r = n.replace(/\s/g, "").length < 2 ? null
      : new RegExp("(?<![a-z0-9])" + n.split(" ").map(esc).join("[\\s-]*") + (n.length <= 4 ? "(?![a-z0-9])" : ""));
    kwCache.set(kw, r);
  }
  return r;
}
export const hasWord = (hay, kw) => { const r = kwRegex(kw); return !!r && r.test(hay); };

const ibanKey = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");

const IBAN_LEN = { AT: 20, BE: 16, CH: 21, DE: 22, DK: 18, ES: 24, FR: 27, GB: 22, IE: 22, IT: 27, LI: 21, LT: 20, LU: 20, NL: 18, PL: 28 };
/* IBANs im Text, samt Textstelle davor (um die eigene IBAN eher zu erkennen) */
export function findIbans(text) {
  const out = [], re = /(?<![A-Z0-9])([A-Z]{2})[ \t]?(?=[0-9O]{2})/g, src = String(text || "");
  let m;
  while ((m = re.exec(src))) {
    const len = IBAN_LEN[m[1]]; if (!len) continue;
    let s = m[1], i = m.index + 2;
    while (i < src.length && s.length < len) {
      const c = src[i];
      if (/[A-Za-z0-9]/.test(c)) s += c.toUpperCase();
      else if (c !== " " && c !== "\t") break;
      i++;
    }
    if (s.length !== len) continue;
    if (m[1] === "DE") { s = "DE" + s.slice(2).replace(/O/g, "0").replace(/[IL]/g, "1"); if (!/^DE\d{20}$/.test(s)) continue; }
    out.push({ iban: s, vor: src.slice(Math.max(0, m.index - 80), m.index) });
  }
  return out;
}

/* ---------- Zeilen ---------- */
export function toLines(text, lines) {
  if (lines && lines.length) return lines;
  return String(text || "").split(/\r?\n/).map(t => ({ t: t.trim() })).filter(l => l.t);
}
const headCount = n => Math.max(6, Math.ceil(n * 0.3));
const inHead = (l, i, n) => l.y != null ? (l.page || 1) === 1 && l.y < 0.28 : i < headCount(n);

/* ---------- Datum ---------- */
const MONTHS = { januar: 1, jan: 1, februar: 2, feb: 2, marz: 3, mar: 3, maerz: 3, april: 4, apr: 4, mai: 5, juni: 6, jun: 6, juli: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, november: 11, nov: 11, dezember: 12, dez: 12 };
function mkDate(y, m, d) {
  if (y < 100) y += y > 70 ? 1900 : 2000;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const x = new Date(y, m - 1, d);
  return x.getMonth() === m - 1 ? isoDate(x) : null;
}
export function findDates(text, lines, now = today()) {
  const L = toLines(text, lines), out = [];
  const res = [
    [/(?<![\d.])([0-3]?\d) ?\. ?([01]?\d) ?\. ?(\d{4}|\d{2})(?!\d)/g, m => mkDate(+m[3], +m[2], +m[1])],
    [/(?<!\d)([0-3]?\d)\.? ?(januar|februar|märz|maerz|marz|april|mai|juni|juli|august|september|oktober|november|dezember|jan|feb|mär|mar|apr|jun|jul|aug|sept|sep|okt|nov|dez)\.? ?(\d{4})(?!\d)/gi,
      m => mkDate(+m[3], MONTHS[m[2].toLowerCase().replace("ä", "a")], +m[1])],
    [/(?<!\d)((?:19|20)\d\d)-(\d\d)-(\d\d)(?!\d)/g, m => mkDate(+m[1], +m[2], +m[3])]
  ];
  L.forEach((l, i) => {
    const t = l.t.replace(/(?<=\d)[Oo](?=[\d.])|(?<=\.)[Oo](?=\d)/g, "0");
    for (const [re, mk] of res) {
      for (const m of t.matchAll(re)) {
        const date = mk(m);
        if (!date || date > now) continue;
        let before = fold(t.slice(Math.max(0, m.index - 40), m.index));
        if (!before.replace(/[\W_]/g, "") && i > 0) before = fold(L[i - 1].t).slice(-40) + " " + before;
        const after = fold(t.slice(m.index + m[0].length, m.index + m[0].length + 8));
        if (/(geburt|geboren|geb\.|gultig|fallig|zahlbar|bis zum|spatestens|frist|seit)[^\d]{0,16}$/.test(before)) continue;
        let prio = 4;
        if (/datum[ .:]*$/.test(before)) prio = 1;
        else if (/(\bvom|\bden|\bstand)[ .:]*$/.test(before) && !/^ ?(bis|-|–)/.test(after)) prio = 2;
        else if (inHead(l, i, L.length) && !/(\bbis|\bvon|-|–)[ .:]*$/.test(before) && !/^ ?(bis|-|–)/.test(after)) prio = 3;
        out.push({ date, prio, line: i, right: (l.x || 0) > 0.5 });
      }
    }
  });
  return out;
}
export function detectDate(text, lines, { now = today(), captured } = {}) {
  const c = findDates(text, lines, now);
  for (const [prio, quelle] of [[1, "Datum-Feld"], [2, "vom"], [3, "Briefkopf"]]) {
    const hit = c.filter(x => x.prio === prio).sort((a, b) => (prio === 3 ? b.right - a.right : 0) || a.line - b.line)[0];
    if (hit) return { datum: hit.date, quelle };
  }
  if (c.length) return { datum: c.map(x => x.date).sort().pop(), quelle: "spätestes Datum" };
  return { datum: captured || now, quelle: "Aufnahme" };
}

/* ---------- Dokumentart ---------- */
function scoreArten(dict, L) {
  const head = norm(L.slice(0, headCount(L.length)).map(l => l.t).join("\n")), all = norm(L.map(l => l.t).join("\n"));
  let best = null;
  for (const [art, words] of Object.entries(dict || {})) {
    let score = 0, len = 0;
    for (const w of words || []) {
      if (!hasWord(all, w)) continue;
      score += hasWord(head, w) ? 3 : 1;
      len = Math.max(len, w.length);
    }
    if (score && (!best || score > best.score || (score === best.score && len > best.len))) best = { art, score, len };
  }
  return best && best.art;
}
export function allArten(regeln) {
  const d = {};
  for (const src of [DEFAULT_ARTEN, regeln && regeln.dokumentarten]) for (const [k, v] of Object.entries(src || {})) d[k] = [...new Set([...(d[k] || []), ...v])];
  return d;
}
export function detectArt(regeln, rule, text, lines) {
  const L = toLines(text, lines);
  return (rule && scoreArten(rule.dokumentarten, L)) || scoreArten(allArten(regeln), L) || (rule && rule.standardArt) || "Dokument";
}

/* ---------- Absender ---------- */
const er = r => ({ alle: [], eines: [], iban: [], nicht: [], ...(r.erkennung || {}) });
export function scoreSenders(regeln, text, lines) {
  const L = toLines(text, lines), body = L.map(l => l.t).join("\n"), hay = norm(body), ibans = ibanKey(body);
  const head = norm(L.slice(0, headCount(L.length)).map(l => l.t).join("\n"));
  /* Merkmale, die mehrere Absender teilen (z. B. die eigene IBAN), zählen weniger */
  const shared = new Map(), count = k => shared.set(k, (shared.get(k) || 0) + 1);
  for (const r of regeln.absender || []) { const e = er(r); new Set([...e.eines.map(norm), ...e.iban.map(ibanKey)]).forEach(count); }
  const out = [];
  for (const rule of regeln.absender || []) {
    const e = er(rule);
    if (e.nicht.some(w => hasWord(hay, w))) continue;
    if (e.alle.length && !e.alle.every(w => hasWord(hay, w))) continue;
    let score = e.alle.length * 4, ibanHit = false, words = 0, inHeader = false;
    for (const i of e.iban) {
      const k = ibanKey(i);
      if (k.length >= 15 && ibans.includes(k)) { score += 10 / (shared.get(k) || 1); ibanHit = true; }
    }
    const seen = new Set();
    for (const w of e.eines) {
      const n = norm(w);
      if (seen.has(n) || !hasWord(hay, w)) continue;
      seen.add(n); if (hasWord(head, w)) inHeader = true;
      if (words++ < 3) score += 5 / (shared.get(n) || 1);
    }
    /* Der Name zählt nicht extra, wenn er schon in einem getroffenen Stichwort steckt */
    if (rule.name && ![...seen].some(n => n.includes(norm(rule.name))) && hasWord(hay, rule.name)) { score += 4; if (hasWord(head, rule.name)) inHeader = true; }
    if (inHeader) score += 2;
    if (score > 0) out.push({ rule, score, ibanHit });
  }
  return out.sort((a, b) => b.score - a.score || (b.rule.gelernt || 0) - (a.rule.gelernt || 0));
}
export function confidence(list) {
  if (!list.length) return "niedrig";
  const margin = list[0].score - (list[1] ? list[1].score : 0);
  if (list[0].score >= 9 && margin >= 3) return "hoch";
  if (list[0].score >= 5 && margin >= 2) return "mittel";
  return "niedrig";
}

/* ---------- Ordner ohne passende Regel ---------- */
const GENERIC = new Set(["arzt", "arzte", "bank", "sonstiges", "sonstige", "archiv", "allgemein", "vertrage", "rechnungen", "steuer", "auto", "haus", "wohnung", "miete", "strom", "gehalt", "schule", "urlaub", "garantie", "briefe", "post", "altersvorsorge", "konto", "depot", "kredit", "kinder", "familie", "arbeit"].map(fold));
export function matchFolderNames(paths, text, lines) {
  const L = toLines(text, lines), all = norm(L.map(l => l.t).join("\n")), head = norm(L.slice(0, headCount(L.length)).map(l => l.t).join("\n"));
  const out = [];
  for (const p of paths || []) {
    const segs = p.split("/"), leaf = segs[segs.length - 1];
    if (segs.length < 2 || leaf.length < 3 || /^\d/.test(leaf) || GENERIC.has(fold(leaf)) || !hasWord(all, leaf)) continue;
    out.push({ ordner: p, name: leaf, score: (hasWord(head, leaf) ? 3 : 1) + Math.min(leaf.length, 20) / 20 });
  }
  return out.sort((a, b) => b.score - a.score);
}
export function matchHints(regeln, text, lines) {
  const all = norm(toLines(text, lines).map(l => l.t).join("\n"));
  return (regeln.ordnerHinweise || []).map(h => ({ ordner: h.ordner, score: (h.stichworte || []).filter(w => hasWord(all, w)).length }))
    .filter(h => h.score).sort((a, b) => b.score - a.score);
}

/* Zielordner, wenn der Absender von Hand geändert wird. Vorrang: von Hand gewählter Ordner (bleibt) > Regel des Absenders >
   gewählter oder gleichnamiger Absenderordner im selben Bereich > neuer Unterordner im selben Bereich (wird beim Ablegen
   wie jeder neue Ordner erst nachgefragt). Liefert den neuen Pfad oder null (Pfad bleibt). */
export function senderFolder(regeln, { absender, vorher = "", pfad = [], pfadManuell = false, itemPath = "", paths = [] }) {
  if (pfadManuell || !absender) return null;
  const rule = findSender(regeln, absender);
  if (rule?.ordner) return rule.ordner.split("/");
  if (itemPath) return itemPath.split("/");
  const bereich = pfad[0], name = cleanFolder(absender), want = fold(name);
  if (!bereich || bereich === EINGANG || !want) return null;
  const same = paths.map(p => p.split("/")).filter(s => s[0] === bereich && s.length > 1 && fold(s[s.length - 1]) === want).sort((a, b) => a.length - b.length)[0];
  if (same) return same;
  if (fold(cleanFolder(vorher)) === want) return null;
  if (pfad.length === 1) return [bereich, name];
  /* Gehörte der bisherige Ordner einem (anderen) Absender? Dann neuer Absenderordner an derselben Stelle. */
  const cur = pfad.join("/"), leaf = fold(pfad[pfad.length - 1]);
  const senderDir = (regeln.absender || []).some(r => r.ordner === cur) || (vorher && leaf === fold(cleanFolder(vorher)));
  return senderDir ? [...pfad.slice(0, -1), name] : null;
}

/* ---------- Firmenname, Domain, Nummern ---------- */
const FIRM = /(GmbH|\bAG\b|e\. ?V\.|\bKG\b|\bSE\b|\beG\b|VVaG|mbH|Praxis|Finanzamt|Sparkasse|Volksbank|Raiffeisenbank|[Bb]ank\b|[Vv]ersicherung|[Kk]rankenkasse|Stadtwerke|Landratsamt|Stadtverwaltung|Kanzlei|Apotheke|Klinik)/;
export function findFirm(text, lines) {
  const L = toLines(text, lines), n = Math.max(12, Math.ceil(L.length * 0.4));
  const candidates = [...L.slice(0, n), ...L.slice(n).filter(l => /GmbH|\bAG\b|e\. ?V\./.test(l.t)).slice(-3)];
  for (const l of candidates) {
    for (let seg of l.t.split(/\s[-–|]\s|[|·•;,]|\s{3,}/)) {
      seg = seg.trim();
      if (!FIRM.test(seg) || /^(Herrn?|Frau|c\/o)\b/i.test(seg) || seg.length > 60 || seg.length < 4) continue;
      const legal = /^(.*?(?:GmbH(?: ?& ?Co\.? ?KG)?|\bAG\b|e\. ?V\.|\bKG\b|\bSE\b|\beG\b|VVaG|mbH))/.exec(seg);
      if (legal) seg = legal[1];
      if (/\d{5}|IBAN|BIC|:|@|www\./i.test(seg) || seg.split(" ").length > 7) continue;
      if (seg.replace(/[^\p{L}]/gu, "").length >= 4) return seg;
    }
  }
  return "";
}
const FREEMAIL = /^(gmail|googlemail|gmx|web|t-online|outlook|hotmail|live|yahoo|icloud|me|freenet|arcor|posteo|mailbox|aol|proton|protonmail)\./i;
export function findDomains(text) {
  const out = [];
  for (const m of String(text || "").matchAll(/(?:[\w.+-]+ ?@ ?|\bwww\.)((?:[a-z0-9-]+\.)+[a-z]{2,})/gi)) {
    const d = m[1].toLowerCase().split(".").slice(-2).join(".");
    if (!FREEMAIL.test(d) && !out.includes(d)) out.push(d);
  }
  return out;
}
export function findNumbers(text) {
  const out = [];
  const re = /(Kunden|Versicherungsschein|Versicherungs|Vertrags|Mitglieds?|Versicherten|Beitrags|Steuer|Personal|Debitoren|Kd\.)[- ]?(?:nummer|nr\.?|konto)[ \t]*[:#.]?[ \t]*([A-Z]{0,4}[-\/ ]?\d[A-Z0-9\/.\- ]{2,24})/gi;
  for (const m of String(text || "").matchAll(re)) {
    const v = m[2].split(/\s{2,}| (?=[A-Za-zÄÖÜ]{2,})/)[0].replace(/[ .\-\/]+$/, "").trim();
    if ((v.match(/\d/g) || []).length >= 4 && !out.includes(v)) out.push(v);
  }
  return out;
}

/* ---------- Gesamtergebnis ---------- */
export function classify(regeln, text, { lines, paths = [], now = today(), captured } = {}) {
  const list = scoreSenders(regeln, text, lines), top = list[0];
  const { datum, quelle } = detectDate(text, lines, { now, captured });
  const art = detectArt(regeln, top && top.rule, text, lines);
  const r = { ruleId: "", absender: "", ordner: "", conf: "niedrig", art, datum, datumQuelle: quelle, alternativen: [] };
  const hints = matchHints(regeln, text, lines), folders = matchFolderNames(paths, text, lines);
  if (top) {
    Object.assign(r, { ruleId: top.rule.id, absender: top.rule.name, ordner: top.rule.ordner || "", conf: confidence(list) });
    r.alternativen = list.slice(1, 3).map(x => x.rule.ordner);
  } else if (folders.length) {
    Object.assign(r, { absender: folders[0].name, ordner: folders[0].ordner, conf: folders[0].score >= 3 && (!folders[1] || folders[0].score - folders[1].score >= 1) ? "mittel" : "niedrig" });
    r.alternativen = folders.slice(1, 3).map(x => x.ordner);
  } else {
    r.absender = shortFirm(findFirm(text, lines));
    r.ordner = hints.length ? hints[0].ordner : "";
  }
  r.alternativen = [...new Set([...r.alternativen, ...hints.map(h => h.ordner), ...folders.map(f => f.ordner)])].filter(p => p && p !== r.ordner).slice(0, 2);
  return r;
}

/* ---------- Lernen ---------- */
export const ruleId = name => "a-" + (fold(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "unbekannt");
export const findSender = (regeln, name) => { const id = ruleId(name), f = fold(name); return (regeln.absender || []).find(r => r.id === id || fold(r.name) === f); };

/* Markante Merkmale, die beim Bestätigen zusätzlich gemerkt würden */
export function suggestFeatures(regeln, text, absender, lines) {
  if (!String(absender || "").trim()) return [];
  const rule = findSender(regeln, absender), mine = rule ? er(rule) : er({});
  const others = (regeln.absender || []).filter(r => r !== rule).map(er);
  const usedWord = w => others.some(o => o.eines.some(x => norm(x) === norm(w)));
  const usedIban = i => others.some(o => o.iban.some(x => ibanKey(x) === ibanKey(i)));
  const out = [];
  const add = (typ, wert) => {
    if (typ === "iban") { if (!usedIban(wert) && !mine.iban.some(x => ibanKey(x) === ibanKey(wert))) out.push({ typ, wert }); }
    else if (!usedWord(wert) && !mine.eines.some(x => norm(x) === norm(wert)) && !out.some(o => norm(o.wert) === norm(wert))) out.push({ typ, wert });
  };
  const ibans = findIbans(text).filter(x => !/(ihrem|ihr|von) (giro)?konto|ihre iban|abgebucht|eingezogen|lastschrift|kontoinhaber/.test(x.vor.toLowerCase()));
  [...new Set(ibans.map(x => x.iban))].slice(0, 3).forEach(i => add("iban", i));
  const firm = findFirm(text, lines);
  if (firm && firm.length >= 5) add("firma", firm);
  const hay = norm(text);
  if (hasWord(hay, absender) && String(absender).length >= 3) add("name", String(absender).trim());
  findDomains(text).slice(0, 2).forEach(d => add("domain", d));
  findNumbers(text).slice(0, 2).forEach(n => add("nummer", n));
  return out.slice(0, 7);
}
export const FEATURE_LABEL = { iban: "IBAN", firma: "Firma", name: "Name", domain: "Web-Adresse", nummer: "Nummer" };

/* Liefert { regeln, gemerkt: [Texte] }; verändert die Eingabe nicht. */
export function learn(regeln, { absender, ordner, art, text = "", merkmale = [], now = Date.now() }) {
  const out = structuredClone({ ...emptyRegeln(), ...regeln });
  const name = String(absender || "").trim(), gemerkt = [];
  if (!name || !ordner || ordner.split("/")[0] === EINGANG) return { regeln: out, gemerkt };
  let rule = findSender(out, name);
  if (!rule) {
    rule = { id: ruleId(name), name, ordner, erkennung: { alle: [], eines: [], iban: [], nicht: [] }, dokumentarten: {}, standardArt: art || "Schreiben", gelernt: 0 };
    out.absender.push(rule);
    gemerkt.push(`Absender ${name} → ${ordner}`);
    delete out.geloescht[rule.id];
  } else if (rule.ordner !== ordner) {
    rule.ordner = ordner; gemerkt.push(`${rule.name} → ${ordner}`);
  }
  rule.erkennung = er(rule);
  for (const m of merkmale) {
    const list = m.typ === "iban" ? rule.erkennung.iban : rule.erkennung.eines;
    if (!list.includes(m.wert)) { list.push(m.wert); gemerkt.push(`${FEATURE_LABEL[m.typ]} ${m.wert}`); }
  }
  if (art && art !== "Dokument") {
    rule.dokumentarten = rule.dokumentarten || {};
    const words = allArten(out)[art] || [art], hay = norm(text);
    if (!rule.dokumentarten[art]) {
      const hit = words.filter(w => hasWord(hay, w));
      if (hit.length) rule.dokumentarten[art] = hit;
    }
    if (!rule.gelernt) rule.standardArt = art;
  }
  rule.gelernt = (rule.gelernt || 0) + 1;
  rule.geaendert = now;
  return { regeln: out, gemerkt };
}

/* ---------- Einlesen und Zusammenführen ---------- */
const arr = x => Array.isArray(x) ? x.filter(v => typeof v === "string" && v.trim()) : [];
export function normalizeRegeln(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  return {
    version: 1,
    absender: (Array.isArray(o.absender) ? o.absender : []).filter(a => a && a.name).map(a => ({
      ...a, id: a.id || ruleId(a.name), ordner: a.ordner || "",
      erkennung: { alle: arr(a.erkennung?.alle), eines: arr(a.erkennung?.eines), iban: arr(a.erkennung?.iban), nicht: arr(a.erkennung?.nicht) },
      dokumentarten: a.dokumentarten || {}, standardArt: a.standardArt || "Schreiben", gelernt: a.gelernt || 0
    })),
    dokumentarten: o.dokumentarten || {},
    ordnerHinweise: (Array.isArray(o.ordnerHinweise) ? o.ordnerHinweise : []).filter(h => h && h.ordner),
    geloescht: o.geloescht || {}
  };
}
/* Zwei Stände zusammenführen: je Absender gewinnt die jüngere Änderung, Löschungen bleiben gelöscht. */
export function mergeRegeln(a, b) {
  a = normalizeRegeln(a); b = normalizeRegeln(b);
  const geloescht = { ...a.geloescht };
  for (const [k, v] of Object.entries(b.geloescht)) geloescht[k] = Math.max(v, geloescht[k] || 0);
  const map = new Map();
  for (const r of [...b.absender, ...a.absender]) {
    const old = map.get(r.id);
    if (!old || (r.geaendert || 0) > (old.geaendert || 0)) map.set(r.id, r);
    else if ((r.geaendert || 0) === (old.geaendert || 0)) {
      const u = k => [...new Set([...old.erkennung[k], ...r.erkennung[k]])];
      map.set(r.id, { ...old, erkennung: { alle: u("alle"), eines: u("eines"), iban: u("iban"), nicht: u("nicht") } });
    }
  }
  const dokumentarten = {};
  for (const src of [b.dokumentarten, a.dokumentarten]) for (const [k, v] of Object.entries(src)) dokumentarten[k] = [...new Set([...(dokumentarten[k] || []), ...arr(v)])];
  const hints = new Map();
  for (const h of [...b.ordnerHinweise, ...a.ordnerHinweise]) hints.set(h.ordner, { ordner: h.ordner, stichworte: [...new Set([...(hints.get(h.ordner)?.stichworte || []), ...arr(h.stichworte)])] });
  return { version: 1, absender: [...map.values()].filter(r => !(geloescht[r.id] >= (r.geaendert || 0))), dokumentarten, ordnerHinweise: [...hints.values()], geloescht };
}
export { namePart };
