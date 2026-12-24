/* Bildbearbeitung: Skalieren, Scan-Optik, eigene Randerkennung, Entzerren. */
import { ANALYSIS, findQuad, refineQuadPx, polyArea, sortQuad, convexQuad } from "./quad.js";
export const MAX_EDGE = 2000;
export const toBlob = (c, q) => new Promise(r => c.toBlob(r, "image/jpeg", q));
export const loadImg = blob => new Promise((res, rej) => { const u = URL.createObjectURL(blob), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error("Bild nicht lesbar")); }; i.src = u; });
export function scaled(img, maxEdge) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height, k = Math.min(1, maxEdge / Math.max(w0, h0));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
/* 90° im Uhrzeigersinn drehen (Bild oder Canvas) */
export function rotate90(src) {
  const w = src.naturalWidth || src.width, hh = src.naturalHeight || src.height;
  const c = document.createElement("canvas"); c.width = hh; c.height = w;
  const x = c.getContext("2d"); x.translate(hh, 0); x.rotate(Math.PI / 2); x.drawImage(src, 0, 0);
  return c;
}
/* Leichte Scan-Optik: Schwarz- und Weißpunkt aus dem Histogramm dehnen, Mitten etwas aufhellen. */
export function enhance(c) {
  const x = c.getContext("2d"), d = x.getImageData(0, 0, c.width, c.height), p = d.data, hist = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) hist[(p[i] * 77 + p[i + 1] * 150 + p[i + 2] * 29) >> 8]++;
  const tot = p.length / 4; let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= tot * 0.01) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= tot * 0.04) { hi = v; break; } }
  lo = Math.min(lo, 90); hi = Math.max(hi, 160);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) { const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo))); lut[v] = 255 * (0.75 * Math.pow(t, 0.92) + 0.25 * v / 255); }
  for (let i = 0; i < p.length; i += 4) { p[i] = lut[p[i]]; p[i + 1] = lut[p[i + 1]]; p[i + 2] = lut[p[i + 2]]; }
  x.putImageData(d, 0, 0);
}
/* ---------- Zuschnitt: Randerkennung (js/quad.js), Perspektive ---------- */
export { polyArea };
function insetQuad(W, H) { const m = 0.04 * Math.min(W, H); return [[m, m], [W - m, m], [W - m, H - m], [m, H - m]]; }
export const CONF_SICHER = 0.7, CONF_MIN = 0.35;   // darunter lieber „Kein Rand erkannt“ als ein falscher Rahmen
/* Analysebild (lange Seite ANALYSIS) in höchstens zwei Halbierungsschritten, damit nichts flimmert (Safari skaliert sonst grob) */
function analysisPixels(c, size = ANALYSIS) {
  const k = Math.min(1, size / Math.max(c.width, c.height)), w = Math.max(8, Math.round(c.width * k)), h = Math.max(8, Math.round(c.height * k));
  let src = c;
  if (Math.max(c.width, c.height) > 2.2 * Math.max(w, h)) {
    const m = document.createElement("canvas"); m.width = 2 * w; m.height = 2 * h;
    const mx = m.getContext("2d"); mx.imageSmoothingQuality = "high"; mx.drawImage(c, 0, 0, m.width, m.height); src = m;
  }
  const sc = document.createElement("canvas"); sc.width = w; sc.height = h;
  const x = sc.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, w, h);
  return { px: x.getImageData(0, 0, w, h).data, w, h, kx: w / c.width, ky: h / c.height };
}
/* liefert { quad, method, conf, info }: method "sicher" (Rahmen grün), "unsicher" (bester Kandidat, Ecken prüfen)
   oder "Rand" (nichts Brauchbares erkannt, Standardrahmen) */
export function detectQuad(c) {
  const W = c.width, H = c.height, t0 = performance.now();
  try {
    const a = analysisPixels(c), r = findQuad(a.px, a.w, a.h), ms = Math.round(performance.now() - t0);
    if (!r.quad || r.conf < CONF_MIN) return { quad: insetQuad(W, H), method: "Rand", conf: r.conf, info: `nichts Sicheres gefunden, ${r.info}, gesamt ${ms} ms` };
    const quad = r.quad.map(p => [Math.min(W, Math.max(0, p[0] / a.kx)), Math.min(H, Math.max(0, p[1] / a.ky))]);
    return { quad, method: r.conf >= CONF_SICHER ? "sicher" : "unsicher", conf: r.conf, info: `${r.info}, gesamt ${ms} ms` };
  } catch (e) { return { quad: insetQuad(W, H), method: "Rand", conf: 0, info: "Fehler " + String(e.message || e).slice(0, 40) }; }
}
function solve8(A, b) {
  const n = 8; for (let i = 0; i < n; i++) A[i].push(b[i]);
  for (let c = 0; c < n; c++) {
    let m = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[m][c])) m = r;
    [A[c], A[m]] = [A[m], A[c]]; const d = A[c][c]; if (Math.abs(d) < 1e-12) return null;
    for (let j = c; j <= n; j++) A[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c]; if (f) for (let j = c; j <= n; j++) A[r][j] -= f * A[c][j]; }
  }
  return A.map(r => r[n]);
}
/* Viereck (OL, OR, UR, UL) per Homographie zu einem geraden Rechteck entzerren */
export function warpQuad(c, q) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let Wd = Math.max(d(q[0], q[1]), d(q[3], q[2])), Hd = Math.max(d(q[0], q[3]), d(q[1], q[2]));
  const k = Math.min(1, MAX_EDGE / Math.max(Wd, Hd)); Wd = Math.max(8, Math.round(Wd * k)); Hd = Math.max(8, Math.round(Hd * k));
  const dst = [[0, 0], [Wd, 0], [Wd, Hd], [0, Hd]], A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = dst[i], [X, Y] = q[i];
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
  }
  const H = solve8(A, b); if (!H) return c;
  const sw = c.width, sh = c.height, src = c.getContext("2d").getImageData(0, 0, sw, sh).data;
  const out = document.createElement("canvas"); out.width = Wd; out.height = Hd;
  const ox = out.getContext("2d"), od = ox.createImageData(Wd, Hd), o = od.data;
  for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) {
    const den = H[6] * x + H[7] * y + 1, sx = (H[0] * x + H[1] * y + H[2]) / den, sy = (H[3] * x + H[4] * y + H[5]) / den;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0, oi = (y * Wd + x) * 4;
    if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) { o[oi] = o[oi + 1] = o[oi + 2] = 255; o[oi + 3] = 255; continue; }
    const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
    for (let ch = 0; ch < 3; ch++) o[oi + ch] = src[i00 + ch] * (1 - fx) * (1 - fy) + src[i10 + ch] * fx * (1 - fy) + src[i01 + ch] * (1 - fx) * fy + src[i11 + ch] * fx * fy;
    o[oi + 3] = 255;
  }
  ox.putImageData(od, 0, 0); return out;
}

/* Antwort prüfen: 4 Punkte, Werte 0 bis 1, konvex, Fläche über 10 %. Liefert Ecken in Pixeln oder null. */
export function validateQuad(r, W, H) {
  if (!r || r.found === false || !Array.isArray(r.ecken) || r.ecken.length !== 4) return null;
  const q = [];
  for (const p of r.ecken) { if (!Array.isArray(p) || p.length !== 2 || !isFinite(+p[0]) || !isFinite(+p[1])) return null; const x = +p[0], y = +p[1]; if (x < -0.02 || x > 1.02 || y < -0.02 || y > 1.02) return null; q.push([Math.min(1, Math.max(0, x)) * W, Math.min(1, Math.max(0, y)) * H]); }
  const sq = sortQuad(q);
  if (!convexQuad(sq) || polyArea(sq) < 0.10 * W * H) return null;
  return sq;
}
/* Ecken (z. B. von der KI) an die echten Blattkanten anlegen */
export function refineQuad(c, q) {
  const a = analysisPixels(c), r = refineQuadPx(a.px, a.w, a.h, q.map(p => [p[0] * a.kx, p[1] * a.ky]));
  return r.map(p => [Math.min(c.width, Math.max(0, p[0] / a.kx)), Math.min(c.height, Math.max(0, p[1] / a.ky))]);
}
