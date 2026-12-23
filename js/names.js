/* Dateinamen und Ordnernamen bereinigen (ohne DOM, auch in Tests benutzt). */
export const today = () => isoDate(new Date());
export const isoDate = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

export const splitExt = n => { const m = /^(.*?)(\.[A-Za-z0-9]{1,5})$/.exec(n); return m ? [m[1], m[2]] : [n, ""]; };

/* Teil eines Dateinamens: Wörter mit Bindestrich, keine Leerzeichen und Unterstriche. */
export const namePart = s => String(s || "").normalize("NFC").replace(/&/g, " und ").replace(/[\s_.,/\\+]+/g, "-")
  .replace(/[^\p{L}\p{N}-]/gu, "").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");

export function buildName({ datum, absender, art, ext = ".pdf" }) {
  return `${datum || today()}_${namePart(absender) || "Unbekannt"}_${namePart(art) || "Dokument"}${ext}`;
}

/* Von Hand eingegebener Name */
export function cleanName(n, datum, ext = ".pdf") {
  let s = String(n || "").normalize("NFC").replace(/\.(pdf|jpe?g|png|webp|gif|heic|heif)$/i, "").replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_()-]/gu, "").replace(/-{2,}/g, "-").replace(/_{2,}/g, "_").replace(/^[-_]+|[-_]+$/g, "");
  if (!s) s = (datum || today()) + "_Dokument";
  return s.slice(0, 120) + ext;
}

/* Letzte Sicherung vor OneDrive: verbotene Zeichen und reservierte Namen */
export function safeName(n) {
  const [stem, ext] = splitExt(String(n || "").normalize("NFC"));
  let t = stem.replace(/[\u0000-\u001f"*:<>?/\\|]/g, "-").replace(/\s+/g, " ").trim().replace(/^[.\s]+|[.\s]+$/g, "");
  if (!t || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t)) t = "Dokument";
  return t.slice(0, 120) + ext;
}

export const numbered = (name, n) => { if (n < 2) return name; const [s, e] = splitExt(name); return `${s} (${n})${e}`; };

export const LEGAL = /[\s,]+(GmbH\s*&\s*Co\.?\s*KG|GmbH|AG|SE|KG|UG|e\.\s?V\.|eV|VVaG|mbH|eG|OHG|GbR|Ltd\.?|Inc\.?)(?![\p{L}])\.?$/iu;
export const shortFirm = n => { let t = String(n || "").trim(); for (let i = 0; i < 2; i++) t = t.replace(LEGAL, "").trim(); return t; };
export const cleanFolder = n => shortFirm(String(n || "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim()).replace(/[. ]+$/, "").slice(0, 80);

export const normName = n => { const [s, e] = splitExt(n); return (s.replace(/\s\(\d+\)$/, "") + e).toLowerCase(); };
const normTxt = t => String(t || "").toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
/* Gleiches Datum, ähnlicher Absender und ähnliche Art: vermutlich dasselbe Dokument */
export function metaMatch(n, meta) {
  const m = /^(\d{4}-\d{2}-\d{2})_(.+?)_(.+)\.[A-Za-z0-9]+$/.exec(n || "");
  if (!m || !meta || !meta.absender || !meta.art) return false;
  const a = normTxt(m[2]), b = normTxt(meta.absender), c = normTxt(m[3]), e = normTxt(meta.art);
  return m[1] === meta.datum && (a === b || a.includes(b) || b.includes(a)) && (c === e || c.includes(e) || e.includes(c));
}
