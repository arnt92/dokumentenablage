/* PDF: Text auslesen und Seiten rendern (pdf.js), sowie ein kleiner PDF-Writer für gescannte Seiten. */
import { toBlob, loadImg, scaled } from "./crop.js";

const url = p => new URL("../vendor/pdfjs/" + p, import.meta.url).href;
let lib = null;
async function pdfjs() {
  if (!lib) {
    lib = await import("../vendor/pdfjs/pdf.min.mjs");
    lib.GlobalWorkerOptions.workerSrc = url("pdf.worker.min.mjs");
  }
  return lib;
}
async function openPdf(blob) {
  const p = await pdfjs();
  const task = p.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: url("cmaps/"), cMapPacked: true, standardFontDataUrl: url("standard_fonts/"), isEvalSupported: false });
  return { p, doc: await task.promise, close: () => task.destroy() };
}
/* Textebene der ersten Seiten als Zeilen mit Position (0..1) */
export async function pdfText(blob, maxPages = 3) {
  const { p, doc, close } = await openPdf(blob), lines = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
      const items = tc.items.filter(i => i.str && i.str.trim()).map(i => { const t = p.Util.transform(vp.transform, i.transform); return { s: i.str, x: t[4], y: t[5], w: i.width, h: Math.hypot(t[2], t[3]) || 10 }; });
      items.sort((a, b) => a.y - b.y || a.x - b.x);
      let row = [];
      const flush = () => {
        if (!row.length) return;
        row.sort((a, b) => a.x - b.x);
        let s = "", end = null;
        for (const i of row) { if (end !== null && i.x - end > i.h * 0.2) s += " "; s += i.s; end = i.x + i.w; }
        lines.push({ t: s.replace(/\s+/g, " ").trim(), x: row[0].x / vp.width, y: row[0].y / vp.height, page: n });
        row = [];
      };
      for (const i of items) { if (row.length && Math.abs(i.y - row[0].y) > row[0].h * 0.5) flush(); row.push(i); }
      flush();
    }
    return { text: lines.map(l => l.t).join("\n"), lines, numPages: doc.numPages };
  } finally { close(); }
}
/* Seiten als JPEG rendern; liefert { pages, numPages } */
export async function renderPdf(blob, maxPages, maxEdge, q = 0.85) {
  const { doc, close } = await openPdf(blob), pages = [];
  try {
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const pg = await doc.getPage(i), v1 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: maxEdge / Math.max(v1.width, v1.height) });
      const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: x, viewport: vp }).promise;
      const b = await toBlob(c, q); pages.push({ blob: b, url: URL.createObjectURL(b), w: c.width, h: c.height });
      pg.cleanup();
    }
    return { pages, numPages: doc.numPages };
  } finally { close(); }
}

/* ---------- PDF-Writer (JPEG-Seiten, DCTDecode). Gleiche Eingabe ergibt bytegleiche Ausgabe. ---------- */
function makePdf(items) {
  const enc = new TextEncoder(), parts = [], offs = []; let pos = 0;
  const put = d => { const b = typeof d === "string" ? enc.encode(d) : d; parts.push(b); pos += b.length; };
  put("%PDF-1.4\n"); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const obj = (n, body) => { offs[n] = pos; put(n + " 0 obj\n"); body(); put("\nendobj\n"); };
  const n = items.length, kidsRef = items.map((_, k) => (3 + 3 * k) + " 0 R").join(" ");
  obj(1, () => put("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => put(`<< /Type /Pages /Kids [${kidsRef}] /Count ${n} >>`));
  items.forEach((it, k) => {
    /* Jede Seite als A4 ohne Rand. Weicht das Seitenverhältnis bis 10 % von A4 ab (normale Briefe),
       wird das Bild auf A4 angepasst; sonst (z. B. Kassenbon) mittig eingepasst, Rest weiß. */
    const land = it.w > it.h, pw = land ? 842 : 595, ph = land ? 595 : 842, pg = 3 + 3 * k;
    const dev = Math.abs((it.w / it.h) / (pw / ph) - 1), s = Math.min(pw / it.w, ph / it.h);
    const W = dev <= 0.1 ? pw : +(it.w * s).toFixed(2), H = dev <= 0.1 ? ph : +(it.h * s).toFixed(2);
    const X = +((pw - W) / 2).toFixed(2), Y = +((ph - H) / 2).toFixed(2);
    obj(pg, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${pg + 2} 0 R >> >> /Contents ${pg + 1} 0 R >>`));
    const cs = `1 1 1 rg 0 0 ${pw} ${ph} re f q ${W} 0 0 ${H} ${X} ${Y} cm /Im0 Do Q`;
    obj(pg + 1, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
    obj(pg + 2, () => { put(`<< /Type /XObject /Subtype /Image /Width ${it.w} /Height ${it.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${it.bytes.length} >>\nstream\n`); put(it.bytes); put("\nendstream"); });
  });
  const total = 3 + 3 * n, xr = pos;
  put(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) put(String(offs[i]).padStart(10, "0") + " 00000 n \n");
  put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF`);
  return new Blob(parts, { type: "application/pdf" });
}
export async function buildPdf(pages) {
  const items = [];
  for (const p of pages) {
    const c = scaled(await loadImg(p.blob), 2000), b = await toBlob(c, 0.8);
    items.push({ w: c.width, h: c.height, bytes: new Uint8Array(await b.arrayBuffer()) });
  }
  return makePdf(items);
}
