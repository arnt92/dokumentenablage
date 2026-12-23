/* Bildbearbeitung: Skalieren, Scan-Optik, eigene Randerkennung, Entzerren. */
export const MAX_EDGE = 2000;
export const toBlob = (c, q) => new Promise(r => c.toBlob(r, "image/jpeg", q));
export const loadImg = blob => new Promise((res, rej) => { const u = URL.createObjectURL(blob), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error("Bild nicht lesbar")); }; i.src = u; });
export function scaled(img, maxEdge) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height, k = Math.min(1, maxEdge / Math.max(w0, h0));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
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
/* ---------- Zuschnitt: Randerkennung, Perspektive ---------- */
/* ---------- Randerkennung (eigene Kanten- und Linien-Methode, ohne Bibliothek) ---------- */
export const polyArea = q => { let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; };
function insetQuad(W, H) { const m = 0.04 * Math.min(W, H); return [[m, m], [W - m, m], [W - m, H - m], [m, H - m]]; }
const sortQuad = pts => {
  const s = pts.map(p => p[0] + p[1]), d = pts.map(p => p[0] - p[1]);
  return [pts[s.indexOf(Math.min(...s))], pts[d.indexOf(Math.max(...d))], pts[s.indexOf(Math.max(...s))], pts[d.indexOf(Math.min(...d))]];
};
function quadOk(q, W, H) {
  if (polyArea(q) < 0.15 * W * H) return false;
  let sgn = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (sgn && Math.sign(cr) !== sgn) return false; sgn = Math.sign(cr) || sgn;
    const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const ang = Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / ((Math.hypot(...v1) * Math.hypot(...v2)) || 1)))) * 180 / Math.PI;
    if (ang < 50 || ang > 130) return false;
  }
  return true;
}
function gauss(g, w, h) {
  const t = new Float32Array(w * h), o = new Float32Array(w * h), K = [1, 4, 6, 4, 1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let d = -2; d <= 2; d++) a += K[d + 2] * g[y * w + Math.min(w - 1, Math.max(0, x + d))]; t[y * w + x] = a / 16; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let d = -2; d <= 2; d++) a += K[d + 2] * t[Math.min(h - 1, Math.max(0, y + d)) * w + x]; o[y * w + x] = a / 16; }
  return o;
}
function sobel(g, w, h) {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], f = g[i + 1], e = g[i + w - 1], j = g[i + w], k = g[i + w + 1];
    const sx = (c + 2 * f + k - a - 2 * d - e) / 4, sy = (e + 2 * j + k - a - 2 * b - c) / 4;
    gx[i] = sx; gy[i] = sy; mag[i] = Math.hypot(sx, sy);
  }
  return { gx, gy, mag };
}
function canny(G, w, h, hi, lo) {
  const { gx, gy, mag } = G, nms = new Uint8Array(w * h), out = new Uint8Array(w * h), st = new Int32Array(w * h); let sp = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, m = mag[i]; if (m < lo) continue;
    const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]); let a, b;
    if (ay <= ax * 0.4142) { a = mag[i - 1]; b = mag[i + 1]; }
    else if (ay >= ax * 2.4142) { a = mag[i - w]; b = mag[i + w]; }
    else if ((gx[i] > 0) === (gy[i] > 0)) { a = mag[i - w - 1]; b = mag[i + w + 1]; }
    else { a = mag[i - w + 1]; b = mag[i + w - 1]; }
    if (m >= a && m >= b) { nms[i] = m >= hi ? 2 : 1; if (m >= hi) { out[i] = 1; st[sp++] = i; } }
  }
  while (sp) {
    const i = st[--sp];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = i + dy * w + dx; if (nms[j] && !out[j]) { out[j] = 1; st[sp++] = j; } }
  }
  return out;
}
function nearMap(e, w, h, r) {
  const t = new Uint8Array(w * h), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (e[y * w + x]) for (let d = -r; d <= r; d++) { const xx = x + d; if (xx >= 0 && xx < w) t[y * w + xx] = 1; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (t[y * w + x]) for (let d = -r; d <= r; d++) { const yy = y + d; if (yy >= 0 && yy < h) o[yy * w + x] = 1; }
  return o;
}
const TC = Array.from({ length: 180 }, (_, t) => Math.cos(t * Math.PI / 180)), TS = Array.from({ length: 180 }, (_, t) => Math.sin(t * Math.PI / 180));
function houghLines(e, G, w, h) {
  const off = Math.ceil(Math.hypot(w, h)), R = 2 * off + 1, acc = new Int32Array(180 * R);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (!e[i]) continue;
    let th = Math.atan2(G.gy[i], G.gx[i]); if (th < 0) th += Math.PI;
    const b0 = Math.round(th * 180 / Math.PI);
    for (let dt = -5; dt <= 5; dt++) { const t = (b0 + dt + 180) % 180; acc[t * R + Math.round(x * TC[t] + y * TS[t]) + off]++; }
  }
  const minV = Math.max(12, 0.22 * Math.min(w, h)), cand = [];
  for (let t = 0; t < 180; t++) for (let r = 0; r < R; r++) {
    const v = acc[t * R + r]; if (v < minV) continue;
    let ok = true;
    for (let dt = -3; dt <= 3 && ok; dt++) {
      let tt = t + dt, rr = r;
      if (tt < 0) { tt += 180; rr = 2 * off - r; } else if (tt >= 180) { tt -= 180; rr = 2 * off - r; }
      for (let dr = -6; dr <= 6; dr++) {
        const r2 = rr + dr; if (r2 < 0 || r2 >= R || (tt === t && r2 === r)) continue;
        const v2 = acc[tt * R + r2]; if (v2 > v || (v2 === v && (tt * R + r2) < (t * R + r))) { ok = false; break; }
      }
    }
    if (ok) cand.push({ t, rho: r - off, v });
  }
  return cand.sort((a, b) => b.v - a.v).slice(0, 40);
}
const lineAng = (a, b) => { const d = Math.abs(a.t - b.t); return Math.min(d, 180 - d); };
function isect(a, b) {
  const det = TC[a.t] * TS[b.t] - TS[a.t] * TC[b.t]; if (Math.abs(det) < 0.15) return null;
  return [(a.rho * TS[b.t] - TS[a.t] * b.rho) / det, (TC[a.t] * b.rho - a.rho * TC[b.t]) / det];
}
function orientMaps(e, G, w, h) {
  const per = Array.from({ length: 12 }, () => new Uint8Array(w * h));
  for (let i = 0; i < w * h; i++) if (e[i]) { let th = Math.atan2(G.gy[i], G.gx[i]); if (th < 0) th += Math.PI; per[Math.min(11, Math.floor(th / (Math.PI / 12)))][i] = 1; }
  const near = per.map(m => nearMap(m, w, h, 2));
  return near.map((m, b) => { const o = new Uint8Array(w * h), a = near[(b + 11) % 12], c = near[(b + 1) % 12]; for (let i = 0; i < w * h; i++) o[i] = m[i] | a[i] | c[i]; return o; });
}
function sideSupport(tol, w, h, p, q) {
  let th = Math.atan2(q[0] - p[0], -(q[1] - p[1])); if (th < 0) th += Math.PI; if (th >= Math.PI) th -= Math.PI;
  const near = tol[Math.min(11, Math.floor(th / (Math.PI / 12)))], n = 60; let s = 0;
  for (let i = 1; i < n; i++) {
    const t = i / n, x = Math.round(p[0] + (q[0] - p[0]) * t), y = Math.round(p[1] + (q[1] - p[1]) * t);
    s += (x < 0 || y < 0 || x >= w || y >= h) ? 0.5 : near[y * w + x];
  }
  return s / (n - 1);
}
function bestQuadFor(lines, near, w, h) {
  const cx = w / 2, cy = h / 2, minSep = 0.2 * Math.min(w, h), pairs = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const a = lines[i], b = lines[j]; if (lineAng(a, b) > 20) continue;
    const da = cx * TC[b.t] + cy * TS[b.t] - b.rho, px = cx - da * TC[b.t], py = cy - da * TS[b.t];   // Fußpunkt auf b
    if (Math.abs(px * TC[a.t] + py * TS[a.t] - a.rho) >= minSep) pairs.push([a, b]);
  }
  let best = null; const mx = 0.1 * w, my = 0.1 * h;
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    const [a1, b1] = pairs[i], [a2, b2] = pairs[j]; if (lineAng(a1, a2) < 50) continue;
    const c = [isect(a1, a2), isect(a1, b2), isect(b1, b2), isect(b1, a2)];
    if (c.some(p => !p || p[0] < -mx || p[0] > w + mx || p[1] < -my || p[1] > h + my)) continue;
    const q = sortQuad(c.map(p => [Math.min(w - 1, Math.max(0, p[0])), Math.min(h - 1, Math.max(0, p[1]))]));
    if (!quadOk(q, w, h)) continue;
    const sup = [0, 1, 2, 3].map(k => sideSupport(near, w, h, q[k], q[(k + 1) % 4])), mean = (sup[0] + sup[1] + sup[2] + sup[3]) / 4;
    if (Math.min(...sup) < 0.25) continue;
    const score = mean * mean * Math.pow(polyArea(q) / (w * h), 0.5);
    if (!best || score > best.score) best = { q, score, mean };
  }
  return best;
}
function sideStrength(mag, w, h, p, q) {
  let s = 0; const n = 30;
  for (let i = 1; i < n; i++) { const t = i / n, x = Math.round(p[0] + (q[0] - p[0]) * t), y = Math.round(p[1] + (q[1] - p[1]) * t); let m = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h) m = Math.max(m, mag[yy * w + xx]); } s += m; }
  return s / (n - 1);
}
function refineCorners(q, mag, w, h, R = 3) {
  q = q.map(p => p.slice());
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 4; i++) {
    const prev = q[(i + 3) % 4], next = q[(i + 1) % 4]; let best = q[i], bs = -1;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const c = [Math.min(w - 1, Math.max(0, q[i][0] + dx)), Math.min(h - 1, Math.max(0, q[i][1] + dy))];
      const s = sideStrength(mag, w, h, c, prev) + sideStrength(mag, w, h, c, next) - 0.3 * Math.hypot(dx, dy);
      if (s > bs) { bs = s; best = c; }
    }
    q[i] = best;
  }
  return q;
}
/* liefert { quad, method, info }: method "Kanten" (Linien gefunden) oder "Rand" (nichts Sicheres erkannt) */
export function detectQuad(c) {
  const W = c.width, H = c.height, t0 = performance.now();
  try {
    const k = Math.min(1, 500 / Math.max(W, H)), w = Math.round(W * k), h = Math.round(H * k);
    const sc = document.createElement("canvas"); sc.width = w; sc.height = h;
    const x = sc.getContext("2d"); x.drawImage(c, 0, 0, w, h);
    const p = x.getImageData(0, 0, w, h).data, g0 = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) g0[i] = (p[i * 4] * 77 + p[i * 4 + 1] * 150 + p[i * 4 + 2] * 29) / 256;
    let best = null, gA = gauss(g0, w, h); const variants = [gA, gauss(gA, w, h)];
    for (let v = 0; v < variants.length; v++) {
      const G = sobel(variants[v], w, h), sample = []; for (let i = 0; i < G.mag.length; i += 5) sample.push(G.mag[i]);
      sample.sort((a, b) => a - b);
      for (const pc of [0.9, 0.95, 0.98]) {
        const hi = sample[Math.floor(pc * (sample.length - 1))], lo = 0.5 * hi; if (hi < 4) continue;
        const e = canny(G, w, h, hi, lo), lines = houghLines(e, G, w, h); if (lines.length < 4) continue;
        const r = bestQuadFor(lines, orientMaps(e, G, w, h), w, h);
        if (r && (!best || r.score > best.score)) best = { ...r, mag: G.mag };
      }
    }
    const ms = Math.round(performance.now() - t0);
    if (!best || best.mean < 0.5) return { quad: insetQuad(W, H), method: "Rand", info: `nichts Sicheres gefunden${best ? ", beste Sicherheit " + best.mean.toFixed(2) : ""}, ${ms} ms` };
    const q = refineCorners(best.q, best.mag, w, h);
    return { quad: q.map(p => [Math.min(W, Math.max(0, p[0] / k)), Math.min(H, Math.max(0, p[1] / k))]), method: "Kanten", info: `Sicherheit ${best.mean.toFixed(2)}, ${ms} ms` };
  } catch (e) { return { quad: insetQuad(W, H), method: "Rand", info: "Fehler " + String(e.message || e).slice(0, 40) }; }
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

const convexQuad = q => { let sg = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4], cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (!cr || (sg && Math.sign(cr) !== sg)) return false; sg = Math.sign(cr); } return true; };
/* Antwort prüfen: 4 Punkte, Werte 0 bis 1, konvex, Fläche über 10 %. Liefert Ecken in Pixeln oder null. */
export function validateQuad(r, W, H) {
  if (!r || r.found === false || !Array.isArray(r.ecken) || r.ecken.length !== 4) return null;
  const q = [];
  for (const p of r.ecken) { if (!Array.isArray(p) || p.length !== 2 || !isFinite(+p[0]) || !isFinite(+p[1])) return null; const x = +p[0], y = +p[1]; if (x < -0.02 || x > 1.02 || y < -0.02 || y > 1.02) return null; q.push([Math.min(1, Math.max(0, x)) * W, Math.min(1, Math.max(0, y)) * H]); }
  const sq = sortQuad(q);
  if (!convexQuad(sq) || polyArea(sq) < 0.10 * W * H) return null;
  return sq;
}
function gradMag(c) {
  const k = Math.min(1, 500 / Math.max(c.width, c.height)), w = Math.round(c.width * k), h = Math.round(c.height * k);
  const sc = document.createElement("canvas"); sc.width = w; sc.height = h; const x = sc.getContext("2d"); x.drawImage(c, 0, 0, w, h);
  const p = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = (p[i * 4] * 77 + p[i * 4 + 1] * 150 + p[i * 4 + 2] * 29) / 256;
  return { mag: sobel(gauss(g, w, h), w, h).mag, w, h, k };
}
export function refineQuad(c, q) {
  const G = gradMag(c), qs = refineCorners(q.map(p => [p[0] * G.k, p[1] * G.k]), G.mag, G.w, G.h, 6);
  return qs.map(p => [Math.min(c.width, Math.max(0, p[0] / G.k)), Math.min(c.height, Math.max(0, p[1] / G.k))]);
}
