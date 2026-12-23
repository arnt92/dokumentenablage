/* Texterkennung auf dem Gerät mit tesseract.js (Deutsch), läuft in einem Worker. */
import { loadImg, scaled } from "./crop.js";

const url = p => new URL("../vendor/tesseract/" + p, import.meta.url).href;
let workerP = null, onProgress = null;

function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      const { default: T } = await import("../vendor/tesseract/tesseract.esm.min.js");
      let failed;
      const failure = new Promise((_, rej) => { failed = rej; });
      return Promise.race([failure, T.createWorker("deu", 1, {
        workerPath: url("worker.min.js"), corePath: url("core"), langPath: url("lang"),
        workerBlobURL: false, cacheMethod: "none", gzip: true,
        logger: m => { if (m.status === "recognizing text" && onProgress) onProgress(m.progress); },
        errorHandler: e => failed(new Error(String(e)))
      })]);
    })().catch(e => { workerP = null; throw e; });
  }
  return workerP;
}
export async function stopOcr() {
  const p = workerP; workerP = null;
  if (p) try { await (await p).terminate(); } catch {}
}
/* Lange Seite etwa 2000 px, Graustufen, Kontrast gestreckt */
export function preprocess(img) {
  const c = scaled(img, 2000), x = c.getContext("2d"), d = x.getImageData(0, 0, c.width, c.height), p = d.data, hist = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) { const g = (p[i] * 77 + p[i + 1] * 150 + p[i + 2] * 29) >> 8; p[i] = g; hist[g]++; }
  const total = p.length / 4; let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.1) { hi = v; break; } }
  if (hi - lo < 60) { lo = Math.max(0, hi - 60); }
  for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (p[i] - lo) * 255 / (hi - lo || 1))); p[i] = p[i + 1] = p[i + 2] = v; }
  x.putImageData(d, 0, 0);
  return c;
}
/* Mehrere Seiten erkennen. progress(0..1). Liefert { text, lines:[{t,x,y,page}] } */
export async function recognize(blobs, progress, signal) {
  const worker = await getWorker(), lines = [], texts = [];
  const abort = new Promise((_, rej) => { if (signal) signal.addEventListener("abort", () => { stopOcr(); rej(Object.assign(new Error("Abgebrochen"), { code: "cancelled" })); }, { once: true }); });
  abort.catch(() => {});
  for (let n = 0; n < blobs.length; n++) {
    if (signal?.aborted) throw Object.assign(new Error("Abgebrochen"), { code: "cancelled" });
    const c = preprocess(await loadImg(blobs[n]));
    onProgress = p => progress && progress((n + p) / blobs.length);
    const { data } = await Promise.race([worker.recognize(c, {}, { text: true, blocks: true }), abort]);
    texts.push(data.text || "");
    for (const b of data.blocks || []) for (const par of b.paragraphs || []) for (const l of par.lines || []) {
      const t = l.text.replace(/\s+/g, " ").trim();
      if (t) lines.push({ t, x: l.bbox.x0 / c.width, y: l.bbox.y0 / c.height, page: n + 1 });
    }
  }
  onProgress = null;
  lines.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  return { text: texts.join("\n"), lines };
}
