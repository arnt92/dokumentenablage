/* Randerkennung für Dokumentfotos ohne Bibliothek und ohne KI. Reines JS auf RGBA-Pixeln (Analysebild ca. 640 px),
   damit es im Browser und in Node-Tests gleich läuft.
   Ablauf: Kandidaten im halb so großen Bild aus mehreren Verfahren (Untergrund vom Bildrand füllen, glatte Fläche von
   der Mitte füllen, Papier-Masken nach Helligkeit/Farbe/Kantendichte mit Otsu, Hough-Linien auf Farbkanten),
   je Fläche konvexe Hülle -> Viereck. Jede Seite wird an den echten Kantenverlauf angepasst (Farbkontrast Papier ->
   Untergrund je Seite, robuste Geradenanpassung), dann bewertet (Kantenstütze, außen wirklich Untergrund, Form;
   Bildrand zählt als Seite, wenn das Blatt dort anliegt; Farbton zählt auch ohne Helligkeitsunterschied). Liegt ein
   gleich guter kleinerer Kandidat im besten und ist der Streifen dazwischen Untergrund, gewinnt der kleinere.
   Ecken in Pixeln des Analysebilds: OL, OR, UR, UL. */
export const ANALYSIS = 640;

/* ---------- kleine Bildfilter ---------- */
function boxBlur(src, w, h, r) {
  const t = new Float32Array(w * h), o = new Float32Array(w * h), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w; let s = 0;
    for (let k = -r; k <= r; k++) s += src[row + (k < 0 ? 0 : k >= w ? w - 1 : k)];
    for (let x = 0; x < w; x++) {
      t[row + x] = s / n;
      const a = x + r + 1, b = x - r;
      s += src[row + (a < w ? a : w - 1)] - src[row + (b > 0 ? b : 0)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += t[(k < 0 ? 0 : k >= h ? h - 1 : k) * w + x];
    for (let y = 0; y < h; y++) {
      o[y * w + x] = s / n;
      const a = y + r + 1, b = y - r;
      s += t[(a < h ? a : h - 1) * w + x] - t[(b > 0 ? b : 0) * w + x];
    }
  }
  return o;
}
function gauss5(g, w, h) {
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const r = y * w; for (let x = 0; x < w; x++) { const a = x > 1 ? x - 2 : 0, b = x > 0 ? x - 1 : 0, c = x < w - 1 ? x + 1 : w - 1, d = x < w - 2 ? x + 2 : w - 1; t[r + x] = (g[r + a] + 4 * g[r + b] + 6 * g[r + x] + 4 * g[r + c] + g[r + d]) / 16; } }
  for (let y = 0; y < h; y++) { const a = (y > 1 ? y - 2 : 0) * w, b = (y > 0 ? y - 1 : 0) * w, c = (y < h - 1 ? y + 1 : h - 1) * w, d = (y < h - 2 ? y + 2 : h - 1) * w, r = y * w; for (let x = 0; x < w; x++) o[r + x] = (t[a + x] + 4 * t[b + x] + 6 * t[r + x] + 4 * t[c + x] + t[d + x]) / 16; }
  return o;
}
function sobel(g, w, h) {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], f = g[i + 1], e = g[i + w - 1], j = g[i + w], k = g[i + w + 1];
    gx[i] = (c + 2 * f + k - a - 2 * d - e) / 8; gy[i] = (e + 2 * j + k - a - 2 * b - c) / 8;
  }
  return { gx, gy };
}
function otsu(v, step = 1) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < v.length; i += step) { const a = v[i]; if (a < lo) lo = a; if (a > hi) hi = a; }
  if (!(hi > lo)) return lo;
  const hist = new Float64Array(256), k = 255 / (hi - lo); let n = 0;
  for (let i = 0; i < v.length; i += step) { hist[Math.round((v[i] - lo) * k)]++; n++; }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = -1, th = 0;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break;
    sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, b = wB * wF * (mB - mF) * (mB - mF);
    if (b > best) { best = b; th = i; }
  }
  return lo + (th + 0.5) / k;
}
/* binäre Morphologie über Kastensummen (Rand wird fortgesetzt, damit angeschnittene Blätter am Bildrand bleiben) */
function morph(m, w, h, r, dilate) {
  const W1 = w + 1, I = new Int32Array(W1 * (h + 1)), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += m[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; } }
  for (let y = 0; y < h; y++) {
    const y0 = y > r ? y - r : 0, y1 = y + r < h ? y + r + 1 : h;
    for (let x = 0; x < w; x++) {
      const x0 = x > r ? x - r : 0, x1 = x + r < w ? x + r + 1 : w;
      const s = I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
      o[y * w + x] = dilate ? (s > 0 ? 1 : 0) : (s === (y1 - y0) * (x1 - x0) ? 1 : 0);
    }
  }
  return o;
}
const median = a => { if (!a.length) return 0; const s = Float32Array.from(a).sort(); return s[s.length >> 1]; };

/* ---------- Geometrie ---------- */
export const polyArea = q => { let a = 0; for (let i = 0; i < q.length; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % q.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; };
export const sortQuad = pts => {
  const cx = (pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) / 4, cy = (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) / 4;
  const p = pts.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));   // im Uhrzeigersinn (y nach unten)
  let k = 0, best = Infinity; for (let i = 0; i < 4; i++) { const s = p[i][0] + p[i][1]; if (s < best) { best = s; k = i; } }
  return [p[k], p[(k + 1) % 4], p[(k + 2) % 4], p[(k + 3) % 4]];
};
export const convexQuad = q => { let sg = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4], cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (!cr || (sg && Math.sign(cr) !== sg)) return false; sg = Math.sign(cr); } return true; };
function hull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
  for (const p of pts) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
/* geschlossene Hülle vereinfachen (Douglas-Peucker) */
function simplify(poly, eps) {
  if (poly.length <= 4) return poly;
  let far = 0, fd = -1; for (let i = 1; i < poly.length; i++) { const d = (poly[i][0] - poly[0][0]) ** 2 + (poly[i][1] - poly[0][1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const dp = (pts) => {
    if (pts.length < 3) return pts;
    const a = pts[0], b = pts[pts.length - 1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy) || 1;
    let mi = 0, md = -1; for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs((pts[i][0] - a[0]) * dy - (pts[i][1] - a[1]) * dx) / L; if (d > md) { md = d; mi = i; } }
    if (md <= eps) return [a, b];
    const l = dp(pts.slice(0, mi + 1)), r = dp(pts.slice(mi)); return l.slice(0, -1).concat(r);
  };
  const A = dp(poly.slice(0, far + 1)), B = dp(poly.slice(far).concat([poly[0]]));
  return A.slice(0, -1).concat(B.slice(0, -1));
}
/* größtes Viereck mit Ecken auf der (vereinfachten) Hülle */
function maxQuad(poly) {
  const n = poly.length; if (n < 4) return null; if (n === 4) return poly;
  let best = null, ba = -1;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
    const q = [poly[a], poly[b], poly[c], poly[d]], ar = polyArea(q); if (ar > ba) { ba = ar; best = q; }
  }
  return best;
}
function isectLines(l1, l2) {   // Linie: { p:[x,y], d:[dx,dy] }
  const det = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0]; if (Math.abs(det) < 1e-6) return null;
  const t = ((l2.p[0] - l1.p[0]) * l2.d[1] - (l2.p[1] - l1.p[1]) * l2.d[0]) / det;
  return [l1.p[0] + t * l1.d[0], l1.p[1] + t * l1.d[1]];
}

/* ---------- Analysezustand ---------- */
function prepare(px, w, h, edges = true) {
  const n = w * h, L = new Float32Array(n), S = new Float32Array(n), R = new Float32Array(n), Gc = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = px[j], g = px[j + 1], b = px[j + 2];
    L[i] = (r * 77 + g * 150 + b * 29) / 256; S[i] = Math.max(r, g, b) - Math.min(r, g, b); R[i] = r; Gc[i] = g; B[i] = b;
  }
  const Lg = edges ? gauss5(L, w, h) : null, ch = [gauss5(R, w, h), gauss5(Gc, w, h), gauss5(B, w, h)], cg = ch.map(c => sobel(c, w, h));
  // Farbkante nach Di Zenzo: auch helles Blatt auf gleich hellem, aber andersfarbigem Untergrund
  const gx = new Float32Array(n), gy = new Float32Array(n), mag = new Float32Array(n);
  if (edges) for (let i = 0; i < n; i++) {
    let xx = 0, yy = 0, xy = 0;
    for (let c = 0; c < 3; c++) { const a = cg[c].gx[i], b = cg[c].gy[i]; xx += a * a; yy += b * b; xy += a * b; }
    xx /= 3; yy /= 3; xy /= 3;
    const lam = 0.5 * (xx + yy + Math.sqrt((xx - yy) * (xx - yy) + 4 * xy * xy)), m = Math.sqrt(lam), th = 0.5 * Math.atan2(2 * xy, xx - yy);
    mag[i] = m; gx[i] = m * Math.cos(th); gy[i] = m * Math.sin(th);
  }
  // Farbton unabhängig von der Helligkeit (Rot-Blau, Grün-Magenta je Helligkeit): trägt die Kante, wenn Licht und Schatten
  // den Helligkeitsunterschied umkehren (warmes Holz neben dem Blatt mal heller, mal dunkler als das Papier)
  const cc = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) { const r = ch[0][i], g = ch[1][i], b = ch[2][i], k = 100 / ((r + g + b) / 3 + 10); cc[0][i] = (r - b) * k; cc[1][i] = (r + b - 2 * g) * 0.5 * k; }
  return { w, h, L, S, R, Gc, B, Lg, ch, cg, gx, gy, mag, cc };
}
function bil(a, w, h, X, Y) {
  let x = X - 0.5, y = Y - 0.5; if (x < 0) x = 0; if (y < 0) y = 0; if (x > w - 1.001) x = w - 1.001; if (y > h - 1.001) y = h - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return a[i] * (1 - fx) * (1 - fy) + a[i + 1] * fx * (1 - fy) + a[i + w] * (1 - fx) * fy + a[i + w + 1] * fx * fy;
}

/* ---------- Kandidaten aus Papier-Masken ---------- */
function components(m, w, h) {
  const lab = new Int32Array(w * h), st = new Int32Array(w * h), comps = []; let id = 0;
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || lab[s]) continue;
    id++; let sp = 0, area = 0, sx = 0, sy = 0, border = 0; st[sp++] = s; lab[s] = id;
    while (sp) {
      const i = st[--sp], x = i % w, y = (i - x) / w; area++; sx += x; sy += y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border++;
      if (x > 0 && m[i - 1] && !lab[i - 1]) { lab[i - 1] = id; st[sp++] = i - 1; }
      if (x < w - 1 && m[i + 1] && !lab[i + 1]) { lab[i + 1] = id; st[sp++] = i + 1; }
      if (y > 0 && m[i - w] && !lab[i - w]) { lab[i - w] = id; st[sp++] = i - w; }
      if (y < h - 1 && m[i + w] && !lab[i + w]) { lab[i + w] = id; st[sp++] = i + w; }
    }
    comps.push({ id, area, cx: sx / area, cy: sy / area, border });
  }
  return { lab, comps };
}
function quadsFromComponent(lab, id, w, h) {
  const pts = [];
  for (let y = 0; y < h; y++) {
    let a = -1, b = -1; const r = y * w;
    for (let x = 0; x < w; x++) if (lab[r + x] === id) { if (a < 0) a = x; b = x; }
    if (a >= 0) { pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]); }
  }
  if (pts.length < 8) return [];
  const hl = hull(pts), diag = Math.sqrt(w * w + h * h), out = [];
  let poly = simplify(hl, 0.006 * diag);
  for (let e = 0.012; poly.length > 16; e *= 1.5) poly = simplify(hl, e * diag);
  const q = maxQuad(poly); if (q) out.push(sortQuad(q.map(p => p.slice())));
  // Alternative: die vier längsten Hüllkanten verlängern (hilft bei verdeckter oder abgeschnittener Ecke)
  if (poly.length > 4) {
    const edges = poly.map((p, i) => { const r = poly[(i + 1) % poly.length]; return { i, len: Math.hypot(r[0] - p[0], r[1] - p[1]), l: { p, d: [r[0] - p[0], r[1] - p[1]] } }; });
    const top = edges.slice().sort((a, b) => b.len - a.len).slice(0, 4).sort((a, b) => a.i - b.i);
    const c = top.map((e, k) => isectLines(top[(k + 3) % 4].l, e.l));
    if (c.every(p => p && p[0] > -0.05 * w && p[0] < 1.05 * w && p[1] > -0.05 * h && p[1] < 1.05 * h)) {
      const q2 = sortQuad(c.map(p => [Math.min(w, Math.max(0, p[0])), Math.min(h, Math.max(0, p[1]))]));
      if (convexQuad(q2)) out.push(q2);
    }
  }
  return out;
}
function maskCandidates(A) {
  const { w, h, L, S } = A, n = w * h, r = Math.max(2, Math.round(Math.max(w, h) / 200));
  const M = boxBlur(L, w, h, r), sq = new Float32Array(n); for (let i = 0; i < n; i++) sq[i] = L[i] * L[i];
  const V = boxBlur(sq, w, h, r), Sb = boxBlur(S, w, h, r), sd = new Float32Array(n);
  for (let i = 0; i < n; i++) sd[i] = Math.sqrt(Math.max(0, V[i] - M[i] * M[i]));
  // Kantendichte: Papier ist glatt (nur Text), Stoff/Holz/Teppich haben überall kurze Kanten
  const dens = boxBlur(A.mag, w, h, Math.max(2, Math.round(Math.max(w, h) / 100)));
  // Merkmale: weiß (hell, wenig Farbe), weiß und glatt, wenig Kanten, hell und wenig Kanten
  const feats = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const wh = M[i] - Sb[i]; feats[0][i] = wh; feats[1][i] = wh - 1.5 * sd[i]; feats[2][i] = -dens[i]; feats[3][i] = M[i] - 6 * dens[i];
  }
  const out = [], ro = Math.max(1, Math.round(r * 0.75));
  for (const f of feats) {
    const t = otsu(f, 3);
    const t2 = otsu(f.filter((v, i) => i % 3 === 0 && v > t));
    for (const dt of f === feats[2] ? [0, 0.5, 1] : [0, 0.5]) {
      let m = new Uint8Array(n); const tt = t + dt * (t2 - t);
      for (let i = 0; i < n; i++) m[i] = f[i] > tt ? 1 : 0;
      m = morph(morph(m, w, h, ro, false), w, h, ro, true);   // öffnen: Textur-Brücken trennen
      const { lab, comps } = components(m, w, h), cx = w / 2, cy = h / 2, diag = Math.sqrt(w * w + h * h);
      const good = comps.filter(c => c.area > 0.04 * n && c.area < 0.995 * n)
        .map(c => ({ ...c, s: c.area * (1 - 1.2 * Math.sqrt((c.cx - cx) ** 2 + (c.cy - cy) ** 2) / diag) })).sort((a, b) => b.s - a.s).slice(0, 2);
      for (const c of good) for (const q of quadsFromComponent(lab, c.id, w, h)) out.push({ q, src: "Fläche" });
    }
  }
  return out;
}

/* ---------- Kandidaten durch Füllen vom Bildzentrum aus: glatte Fläche, die an Kanten stoppt ---------- */
function floodCandidates(A) {
  const { w, h, mag, Lg } = A, n = w * h, out = [], st = new Int32Array(n);
  const ro = Math.max(2, Math.round(Math.max(w, h) / 160));
  for (const te of [1.6, 4.2]) {
    let m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = mag[i] < te ? 1 : 0;
    m = morph(morph(m, w, h, ro, false), w, h, ro, true);   // öffnen: schmale Lecks durch Kantenlücken trennen
    const lab = new Int32Array(n); let id = 0; const comps = [];
    for (let gy = 1; gy <= 5; gy++) for (let gx = 1; gx <= 5; gx++) {
      const sx = Math.round(w * (0.3 + 0.4 * (gx - 1) / 4)), sy = Math.round(h * (0.3 + 0.4 * (gy - 1) / 4)), s0 = sy * w + sx;
      if (!m[s0] || lab[s0]) continue;
      id++; let sp = 0, area = 0, sumL = 0; st[sp++] = s0; lab[s0] = id;
      while (sp) {
        const i = st[--sp], x = i % w; area++; sumL += Lg[i];
        if (x > 0 && m[i - 1] && !lab[i - 1]) { lab[i - 1] = id; st[sp++] = i - 1; }
        if (x < w - 1 && m[i + 1] && !lab[i + 1]) { lab[i + 1] = id; st[sp++] = i + 1; }
        if (i >= w && m[i - w] && !lab[i - w]) { lab[i - w] = id; st[sp++] = i - w; }
        if (i < n - w && m[i + w] && !lab[i + w]) { lab[i + w] = id; st[sp++] = i + w; }
      }
      comps.push({ id, area, L: sumL / area });
    }
    comps.filter(c => c.area > 0.03 * n && c.area < 0.995 * n).sort((a, b) => b.area * b.L - a.area * a.L).slice(0, 2)
      .forEach(c => { for (const q of quadsFromComponent(lab, c.id, w, h)) out.push({ q, src: "Fläche" }); });
    // Text zerteilt das Blatt in Stücke: alle hellen Stücke um die Mitte zusammennehmen
    const big = comps.filter(c => c.area > 0.002 * n); if (big.length < 2) continue;
    const Lmax = Math.max(...big.map(c => c.L)), keep = new Set(big.filter(c => c.L > Lmax - 15).map(c => c.id));
    if (keep.size < 2) continue;
    const u = new Int32Array(n); for (let i = 0; i < n; i++) if (keep.has(lab[i])) u[i] = 1;
    for (const q of quadsFromComponent(u, 1, w, h)) out.push({ q, src: "Fläche" });
  }
  return out;
}

/* ---------- Untergrund vom Bildrand her füllen (glatter Untergrund); Blatt = größte übrige Fläche ---------- */
function borderCandidates(A) {
  const { w, h, mag } = A, n = w * h, out = [], st = new Int32Array(n);
  const ro = Math.max(2, Math.round(Math.max(w, h) / 160));
  for (const te of [0.7, 1.4, 2.4, 4]) {
    const flat = new Uint8Array(n); for (let i = 0; i < n; i++) flat[i] = mag[i] < te ? 1 : 0;
    const bg = new Uint8Array(n); let sp = 0;
    const push = i => { if (flat[i] && !bg[i]) { bg[i] = 1; st[sp++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    let cnt = 0;
    while (sp) {
      const i = st[--sp], x = i % w; cnt++;
      if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < n - w) push(i + w);
    }
    if (cnt < 0.05 * n) continue;   // Untergrund nicht glatt: andere Verfahren
    let m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = bg[i] ? 0 : 1;
    m = morph(morph(m, w, h, ro, false), w, h, ro, true);
    const { lab, comps } = components(m, w, h), cx = w / 2, cy = h / 2, diag = Math.sqrt(w * w + h * h);
    comps.filter(c => c.area > 0.04 * n && c.area < 0.995 * n)
      .map(c => ({ ...c, s: c.area * (1 - 1.2 * Math.sqrt((c.cx - cx) ** 2 + (c.cy - cy) ** 2) / diag) })).sort((a, b) => b.s - a.s).slice(0, 1)
      .forEach(c => { for (const q of quadsFromComponent(lab, c.id, w, h)) out.push({ q, src: "Fläche" }); });
  }
  return out;
}

/* ---------- Kandidaten von außen nach innen (helles Blatt auf hellem Grund) ----------
   Auf glattem, hellem Untergrund ist die Blattkante oft nur ein feiner Schatten. Von jedem Bildrand aus
   wird pro Zeile/Spalte die erste Kante gesucht, die sich vom Rauschen des Untergrunds abhebt; durch diese
   Treffer wird je Seite eine Gerade gelegt (RANSAC), die über die ganze Seitenlänge getragen sein muss. */
function scanCandidates(A) {
  const { w, h, mag } = A, out = [];
  const strip = []; const sw = Math.max(3, Math.round(0.03 * Math.min(w, h)));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < sw || y < sw || x >= w - sw || y >= h - sw) strip.push(mag[y * w + x]);
  strip.sort((a, b) => a - b);
  const q50 = strip[strip.length >> 1], q90 = strip[Math.floor(strip.length * 0.9)];
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const border = [{ p: [0, 0], d: [1, 0] }, { p: [w - 1, 0], d: [0, 1] }, { p: [0, h - 1], d: [1, 0] }, { p: [0, 0], d: [0, 1] }];
  for (const thr of [Math.max(0.5, 1.6 * q90, 3 * q50), Math.max(0.8, 2.5 * q90, 5 * q50)]) {
    const opts = [];
    for (let k = 0; k < 4; k++) {   // 0 oben, 1 rechts, 2 unten, 3 links
      const horiz = k === 0 || k === 2, L = horiz ? w : h, D = horiz ? h : w, pts = [];
      for (let u = Math.round(0.04 * L); u < 0.96 * L; u++) {
        for (let v = 2; v < 0.6 * D; v++) {
          const x = horiz ? u : k === 1 ? w - 1 - v : v, y = horiz ? (k === 0 ? v : h - 1 - v) : u;
          if (mag[y * w + x] > thr) { pts.push([x, y]); break; }
        }
      }
      const o = [];
      if (pts.length > 0.2 * L) {
        let best = null, bi = 0;
        for (let it = 0; it < 150; it++) {
          const a = pts[Math.floor(rnd() * pts.length)], b = pts[Math.floor(rnd() * pts.length)];
          const dx = b[0] - a[0], dy = b[1] - a[1], ln = Math.hypot(dx, dy); if (ln < 0.15 * L) continue;
          if ((horiz ? Math.abs(dy) / Math.abs(dx || 1e-9) : Math.abs(dx) / Math.abs(dy || 1e-9)) > 0.6) continue;
          let c = 0; for (const p of pts) if (Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / ln < 1.3) c++;
          if (c > bi) { bi = c; best = [a, b, dx, dy, ln]; }
        }
        if (best && bi > 0.25 * L) {
          const [a, , dx, dy, ln] = best, inl = pts.filter(p => Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / ln < 1.3);
          const l = fitLine(inl); if (l) o.push(l);
        }
      }
      if (!o.length || pts.length < 0.6 * L) o.push(border[k]);
      opts.push(o);
    }
    for (const a of opts[0]) for (const b of opts[1]) for (const c of opts[2]) for (const d of opts[3]) {
      const L4 = [a, b, c, d], q = [];
      for (let k = 0; k < 4; k++) { const p = isectLines(L4[(k + 3) % 4], L4[k]); if (!p) break; q.push([Math.min(w - 1, Math.max(0, p[0])), Math.min(h - 1, Math.max(0, p[1]))]); }
      if (q.length === 4 && convexQuad(q) && polyArea(q) > 0.1 * w * h) out.push({ q, src: "Kanten" });
    }
  }
  return out;
}

/* ---------- Kandidaten aus Linien (Hough über Kanten mit Richtung) ---------- */
const TC = Array.from({ length: 180 }, (_, t) => Math.cos(t * Math.PI / 180)), TS = Array.from({ length: 180 }, (_, t) => Math.sin(t * Math.PI / 180));
function lineCandidates(A) {
  const { w, h, gx, gy, mag } = A, n = w * h;
  // Kantenpixel: lokale Maxima, Schwelle nach Median der Gradienten (adaptiv)
  const samp = []; for (let i = 0; i < n; i += 7) samp.push(mag[i]);
  samp.sort((a, b) => a - b);
  const thr = Math.max(0.7, 4 * samp[samp.length >> 1], Math.min(samp[Math.floor(samp.length * 0.7)], 3));
  const off = Math.ceil(Math.sqrt(w * w + h * h)), RR = 2 * off + 1, acc = new Float32Array(180 * RR);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, m = mag[i]; if (m < thr) continue;
    const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]);
    const nb = ay <= ax * 0.4142 ? 1 : ay >= ax * 2.4142 ? w : (gx[i] > 0) === (gy[i] > 0) ? w + 1 : w - 1;
    if (m < mag[i - nb] || m < mag[i + nb]) continue;
    let th = Math.atan2(gy[i], gx[i]); if (th < 0) th += Math.PI;
    const b0 = Math.round(th * 180 / Math.PI);
    for (let dt = -10; dt <= 10; dt++) { const t = (b0 + dt + 180) % 180; acc[t * RR + Math.round(x * TC[t] + y * TS[t]) + off] += 1; }
  }
  const minV = 0.12 * Math.min(w, h), lines = [];
  for (let t = 0; t < 180; t++) for (let r = 2; r < RR - 2; r++) {
    const v = acc[t * RR + r]; if (v < minV) continue;
    let ok = true;
    for (let dt = -4; dt <= 4 && ok; dt++) for (let dr = -5; dr <= 5; dr++) {
      let tt = t + dt, rr = r; if (tt < 0) { tt += 180; rr = 2 * off - r; } else if (tt >= 180) { tt -= 180; rr = 2 * off - r; }
      const r2 = rr + dr; if (r2 < 0 || r2 >= RR || (dt === 0 && dr === 0)) continue;
      const v2 = acc[tt * RR + r2]; if (v2 > v || (v2 === v && tt * RR + r2 < t * RR + r)) { ok = false; break; }
    }
    if (ok) lines.push({ t, rho: r - off, v });
  }
  lines.sort((a, b) => b.v - a.v); const L = lines.slice(0, 30);
  const asLine = l => ({ p: [l.rho * TC[l.t], l.rho * TS[l.t]], d: [-TS[l.t], TC[l.t]] }), ang = (a, b) => { const d = Math.abs(a.t - b.t); return Math.min(d, 180 - d); };
  const pairs = [];
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    if (ang(L[i], L[j]) > 25) continue;
    const pa = asLine(L[i]), pb = asLine(L[j]), dist = Math.abs((pb.p[0] - pa.p[0]) * pa.d[1] - (pb.p[1] - pa.p[1]) * pa.d[0]);
    if (dist > 0.15 * Math.min(w, h)) pairs.push([L[i], L[j]]);
  }
  const out = [], mx = 0.03 * w, my = 0.03 * h;
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    const [a1, b1] = pairs[i], [a2, b2] = pairs[j]; if (ang(a1, a2) < 55) continue;
    const c = [[a1, a2], [a1, b2], [b1, b2], [b1, a2]].map(([u, v]) => isectLines(asLine(u), asLine(v)));
    if (c.some(p => !p || p[0] < -mx || p[0] > w + mx || p[1] < -my || p[1] > h + my)) continue;
    const q = sortQuad(c.map(p => [Math.min(w, Math.max(0, p[0])), Math.min(h, Math.max(0, p[1]))]));
    if (!convexQuad(q) || polyArea(q) < 0.06 * n) continue;
    out.push({ q, src: "Kanten", v: a1.v + b1.v + a2.v + b2.v });
  }
  return out.sort((a, b) => b.v - a.v).slice(0, 12);
}

/* ---------- Seiten verfeinern und bewerten ---------- */
const onBorder = (p, q, w, h, tol) => (p[0] < tol && q[0] < tol) ? "l" : (p[0] > w - tol && q[0] > w - tol) ? "r" : (p[1] < tol && q[1] < tol) ? "t" : (p[1] > h - tol && q[1] > h - tol) ? "b" : "";
const borderLine = (b, w, h) => b === "l" ? { p: [0, 0], d: [0, 1] } : b === "r" ? { p: [w, 0], d: [0, 1] } : b === "t" ? { p: [0, 0], d: [1, 0] } : { p: [0, h], d: [1, 0] };
/* Farbe innen (Papier) und außen (Untergrund) eines Vierecks schätzen; Projektion auf die Richtung Untergrund -> Papier */
function proj(A, q, only = -1) {
  const { w, h, ch } = A, inn = [[], [], []], out = [[], [], []];
  for (let k = 0; k < 4; k++) {
    if (only >= 0 && k !== only) continue;
    const p = q[k], r = q[(k + 1) % 4], dx = r[0] - p[0], dy = r[1] - p[1], len = Math.sqrt(dx * dx + dy * dy) || 1, nx = dy / len, ny = -dx / len;
    for (const f of [0.01, 0.018, 0.028]) for (let i = 1; i < 16; i++) {
      const t = i / 16, bx = p[0] + dx * t, by = p[1] + dy * t, so = f * Math.max(w, h), si = 1.3 * so;
      const ix = bx - nx * si, iy = by - ny * si, ox = bx + nx * so, oy = by + ny * so;
      if (ix >= 0 && iy >= 0 && ix < w && iy < h) for (let c = 0; c < 3; c++) inn[c].push(bil(ch[c], w, h, ix, iy));
      if (ox >= 0 && oy >= 0 && ox < w && oy < h) for (let c = 0; c < 3; c++) out[c].push(bil(ch[c], w, h, ox, oy));
    }
  }
  if (only >= 0 && (out[0].length < 8 || inn[0].length < 8)) return proj(A, q);
  const pin = inn.map(median), pout = out[0].length > 8 ? out.map(median) : pin.map(v => v - 40), d = pin.map((v, c) => v - pout[c]);
  let c = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]), u;
  if (c < 4) { u = [0.577, 0.577, 0.577]; c = Math.max(0, (d[0] + d[1] + d[2]) * 0.577); }   // kein klarer Unterschied: Helligkeit
  else u = d.map(v => v / c);
  return { u, ub: u[0] * pout[0] + u[1] * pout[1] + u[2] * pout[2], c, ref: 0.45 * c, pin, pout };
}
const pval = (A, P, x, y) => { const ch = P.ch || A.ch; let s = -P.ub; for (let c = 0; c < ch.length; c++) s += P.u[c] * bil(ch[c], A.w, A.h, x, y); return s; };
/* beste Kantenstelle quer zur Seite: nach außen Übergang Papier -> Untergrund, innen papierartig, außen nicht */
function probe(A, bx, by, nx, ny, R, step, P) {
  const { w, h, cg } = A, u = P.u, Ds = []; let bi = -1, best = 0;
  for (let s = -R, i = 0; s <= R + 1e-9; s += step, i++) {
    const x = bx + nx * s, y = by + ny * s;
    if (x < 1 || y < 1 || x > w - 1 || y > h - 1) { Ds.push(0); continue; }
    let D = 0; for (let c = 0; c < 3; c++) D -= u[c] * (bil(cg[c].gx, w, h, x, y) * nx + bil(cg[c].gy, w, h, x, y) * ny);
    Ds.push(D);
    if (D > best) {
      const li = pval(A, P, x - nx * 3, y - ny * 3);
      if (li > P.ref && pval(A, P, x + nx * 3, y + ny * 3) < Math.min(P.ref, li - 2) && pval(A, P, x + nx * 7, y + ny * 7) < P.ref) { best = D; bi = i; }
    }
  }
  if (bi < 0) return { D: 0, s: 0 };
  let s = -R + bi * step;
  if (bi > 0 && bi < Ds.length - 1) { const a = Ds[bi - 1], c = Ds[bi + 1], den = a - 2 * best + c; if (den < 0) s += step * 0.5 * (a - c) / den; }
  return { D: best, s };
}
function fitLine(pts) {
  let wts = pts.map(() => 1), line = null;
  for (let it = 0; it < 6; it++) {
    let sw = 0, mx = 0, my = 0; for (let i = 0; i < pts.length; i++) { sw += wts[i]; mx += wts[i] * pts[i][0]; my += wts[i] * pts[i][1]; }
    if (sw < 3) return null; mx /= sw; my /= sw;
    let sxx = 0, syy = 0, sxy = 0; for (let i = 0; i < pts.length; i++) { const dx = pts[i][0] - mx, dy = pts[i][1] - my; sxx += wts[i] * dx * dx; syy += wts[i] * dy * dy; sxy += wts[i] * dx * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy); line = { p: [mx, my], d: [Math.cos(th), Math.sin(th)] };
    const res = pts.map(p => Math.abs((p[0] - mx) * line.d[1] - (p[1] - my) * line.d[0]));
    const c = Math.max(1.2, 3 * median(res));
    wts = res.map(r => r < c ? (1 - (r / c) ** 2) ** 2 : 0);
  }
  line.inl = wts.filter(x => x > 0.3).length / pts.length; return line;
}
function refine(A, q0, radii) {
  const { w, h } = A; let q = q0.map(p => p.slice());
  for (const R of radii) {
    const lines = [];
    for (let k = 0; k < 4; k++) {
      const p = q[k], r = q[(k + 1) % 4], b = onBorder(p, r, w, h, 2.5);
      if (b) { lines.push(borderLine(b, w, h)); continue; }
      const dx = r[0] - p[0], dy = r[1] - p[1], len = Math.sqrt(dx * dx + dy * dy) || 1, nx = dy / len, ny = -dx / len, K = 48, pts = [], P = proj(A, q, k);
      for (let i = 0; i < K; i++) {
        const t = 0.05 + 0.9 * i / (K - 1), bx = p[0] + dx * t, by = p[1] + dy * t, pr = probe(A, bx, by, nx, ny, R, R > 4 ? 1 : 0.5, P);
        if (pr.D > Math.max(0.6, 0.06 * P.c)) pts.push([bx + nx * pr.s, by + ny * pr.s]);
      }
      const fl = pts.length >= K * 0.25 ? fitLine(pts) : null;
      lines.push(fl && fl.inl > 0.3 ? fl : { p: [p[0], p[1]], d: [dx / len, dy / len] });
    }
    const nq = [];
    for (let k = 0; k < 4; k++) {
      const c = isectLines(lines[(k + 3) % 4], lines[k]), o = q[k];
      nq.push(c && Math.abs(c[0] - o[0]) + Math.abs(c[1] - o[1]) < 2.5 * R + 0.15 * Math.max(w, h) ? [Math.min(w, Math.max(0, c[0])), Math.min(h, Math.max(0, c[1]))] : o);
    }
    if (convexQuad(nq)) q = nq;
  }
  return q;
}
/* Kante als Ganzes: an vielen Stellen der Seite Stufe innen minus außen (2-4 px), Anteil positiver Stufen und t-Wert */
function lineStep(A, P, p, dx, dy, nx, ny, t0 = 0.05, t1 = 0.95) {
  const K = 48, d = [], sc = Math.max(A.w, A.h) / ANALYSIS;
  for (let i = 0; i < K; i++) {
    const t = t0 + (t1 - t0) * i / (K - 1), bx = p[0] + dx * t, by = p[1] + dy * t;
    const v = o => pval(A, P, bx + nx * o * sc, by + ny * o * sc);
    const a = Math.min((v(-2) + v(-4)) / 2, v(-9), v(-14)); d.push(Math.min(a - (v(2) + v(4)) / 2, a - (v(6) + v(9)) / 2, a - v(14), a - v(21)));
  }
  const m = median(d), sd = 1.4826 * median(d.map(x => Math.abs(x - m))) + 0.05;   // robust gegen Glanzflecken
  const pos = d.filter(x => x > 0).length / K, tv = m / (sd / Math.sqrt(K));
  return Math.max(0, Math.min(1, (pos - 0.6) / 0.35)) * Math.max(0, Math.min(1, (tv - 3) / 6)) * Math.max(0, Math.min(1, m / (0.3 * P.c + 1e-6)));
}
/* Bildrand als Seite k: gibt es zwischen Bildrand und Gegenseite eine durchgehende Papierkante (geneigt wie die
   Gegenseite)? Dann hat der Kandidat die echte Blattkante übersprungen. Ergebnis 0 (keine) bis 1 (deutlich). */
function innerEdge(A, q, k) {
  const a = q[k], b = q[(k + 1) % 4], c = q[(k + 2) % 4], d = q[(k + 3) % 4];
  const span = Math.max(Math.hypot(d[0] - a[0], d[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1])) || 1;
  let best = 0;
  for (let px = 4; px < 0.35 * span; px += 2.5) {
    const f = px / span, p = [a[0] + (d[0] - a[0]) * f, a[1] + (d[1] - a[1]) * f], r = [b[0] + (c[0] - b[0]) * f, b[1] + (c[1] - b[1]) * f];
    const dx = r[0] - p[0], dy = r[1] - p[1], len = Math.hypot(dx, dy) || 1;
    const nx = dy / len, ny = -dx / len;   // nur der mittlere Teil: die Blattecken können am anderen Bildrand liegen
    best = Math.max(best, localStep(A, p, dx, dy, nx, ny, 0.15, 0.85));   // Farbrichtung der Linie selbst: beide Polaritäten
  }
  return best;
}
/* wie lineStep, aber mit der Farbrichtung genau dieser Linie (Farbton statt Helligkeit, z. B. bläuliches Papier auf weißem Tisch) */
function localStep(A, p, dx, dy, nx, ny, t0 = 0.05, t1 = 0.95, Pref = null) {
  const sc = Math.max(A.w, A.h) / ANALYSIS, ci = [0, 0, 0], co = [0, 0, 0];
  for (let i = 0; i < 16; i++) {
    const t = t0 + (t1 - t0) * i / 15, bx = p[0] + dx * t, by = p[1] + dy * t;
    for (let c = 0; c < 3; c++) for (const o of [-2, -4]) ci[c] += bil(A.ch[c], A.w, A.h, bx + nx * o * sc, by + ny * o * sc) / 32;
    for (let c = 0; c < 3; c++) for (const o of [6, 9, 14, 21]) co[c] += bil(A.ch[c], A.w, A.h, bx + nx * o * sc, by + ny * o * sc) / 64;
  }
  const d = ci.map((v, c) => v - co[c]), c = Math.hypot(...d); if (c < 2.5) return 0;
  const u = d.map(v => v / c);
  if (Pref && Pref.c > 6 && u[0] * Pref.u[0] + u[1] * Pref.u[1] + u[2] * Pref.u[2] < 0) return 0;   // Papier muss innen liegen
  return lineStep(A, { u, ub: u[0] * co[0] + u[1] * co[1] + u[2] * co[2], c: c / 0.3 * 0.6 }, p, dx, dy, nx, ny, t0, t1);
}
/* wie localStep, aber nur im Farbton (helligkeitsunabhängig): Papier innen, andersfarbiger Untergrund außen,
   auch wo ein Lichtfleck den Untergrund heller macht als das Blatt */
function chromaStep(A, p, dx, dy, nx, ny, t0 = 0.05, t1 = 0.95) {
  const sc = Math.max(A.w, A.h) / ANALYSIS, ci = [0, 0], co = [0, 0], cc = A.cc;
  for (let i = 0; i < 16; i++) {
    const t = t0 + (t1 - t0) * i / 15, bx = p[0] + dx * t, by = p[1] + dy * t;
    for (let c = 0; c < 2; c++) for (const o of [-2, -4]) ci[c] += bil(cc[c], A.w, A.h, bx + nx * o * sc, by + ny * o * sc) / 32;
    for (let c = 0; c < 2; c++) for (const o of [6, 9, 14, 21]) co[c] += bil(cc[c], A.w, A.h, bx + nx * o * sc, by + ny * o * sc) / 64;
  }
  const d = [ci[0] - co[0], ci[1] - co[1]], c = Math.hypot(d[0], d[1]); if (c < 3) return 0;   // Farbton-Einheiten: Prozent der Helligkeit
  const u = [d[0] / c, d[1] / c];
  return lineStep(A, { ch: cc, u, ub: u[0] * co[0] + u[1] * co[1], c: c / 0.3 * 0.6 }, p, dx, dy, nx, ny, t0, t1);
}
/* feine Schattenlinie an der Blattkante (1-3 px dunkler als Papier und Untergrund), über die ganze Seite */
function valleyStep(A, p, dx, dy, nx, ny) {
  const K = 48, d = [], sc = Math.max(A.w, A.h) / ANALYSIS, P = { u: [0.577, 0.577, 0.577], ub: 0 };
  for (let i = 0; i < K; i++) {
    const t = 0.05 + 0.9 * i / (K - 1), bx = p[0] + dx * t, by = p[1] + dy * t;
    const v = o => pval(A, P, bx + nx * o * sc, by + ny * o * sc);
    const a = Math.min((v(-3) + v(-5)) / 2, v(-9), v(-14)), o = Math.min((v(4) + v(6)) / 2, v(10), v(16));
    d.push(Math.min(a, o) - Math.min(v(-1), v(0), v(1), v(2)));
  }
  const m = median(d), sd = 1.4826 * median(d.map(x => Math.abs(x - m))) + 0.05;
  const pos = d.filter(x => x > 1).length / K, tv = m / (sd / Math.sqrt(K));
  return Math.max(0, Math.min(1, (pos - 0.6) / 0.35)) * Math.max(0, Math.min(1, (tv - 3) / 9)) * Math.max(0, Math.min(1, (m - 1) / 3));
}
/* schwache Kanten nachführen: jede Seite (Endpunkte einzeln quer verschoben) dorthin, wo die Kante über die ganze
   Länge am deutlichsten ist (Stufe, Farbton oder Schattenlinie); Ecken neu aus den Geraden */
function edgeEvidence(A, p, r, P) {
  const dx = r[0] - p[0], dy = r[1] - p[1], len = Math.hypot(dx, dy) || 1, nx = dy / len, ny = -dx / len;
  return Math.max(localStep(A, p, dx, dy, nx, ny, 0.05, 0.95, P), chromaStep(A, p, dx, dy, nx, ny), 0.8 * Math.max(0, 1 - P.c / 30) * valleyStep(A, p, dx, dy, nx, ny));
}
function snapWeak(A, q, R) {
  const { w, h } = A, lines = [];
  for (let k = 0; k < 4; k++) {
    const p = q[k], r = q[(k + 1) % 4], dx = r[0] - p[0], dy = r[1] - p[1], len = Math.hypot(dx, dy) || 1, nx = dy / len, ny = -dx / len;
    if (onBorder(p, r, w, h, 2.5)) { lines.push({ p, d: [dx / len, dy / len] }); continue; }
    const at = (s1, s2) => [[p[0] + nx * s1, p[1] + ny * s1], [r[0] + nx * s2, r[1] + ny * s2]], P = proj(A, q, k);
    let b1 = 0, b2 = 0, be = edgeEvidence(A, ...at(0, 0), P);
    for (let s = -R; s <= R; s += R / 6) { const e = edgeEvidence(A, ...at(s, s), P); if (e > be + 0.02) { be = e; b1 = b2 = s; } }   // parallel
    for (const st of [R / 6, R / 18]) {   // dann jedes Ende einzeln (Neigung)
      const c1 = b1, c2 = b2;
      for (let s1 = -2 * st; s1 <= 2 * st + 1e-9; s1 += st) for (let s2 = -2 * st; s2 <= 2 * st + 1e-9; s2 += st) {
        if (!s1 && !s2) continue;
        const e = edgeEvidence(A, ...at(c1 + s1, c2 + s2), P); if (e > be + 0.02) { be = e; b1 = c1 + s1; b2 = c2 + s2; }
      }
    }
    const [a, b] = at(b1, b2); lines.push({ p: a, d: [b[0] - a[0], b[1] - a[1]] });
  }
  const out = [];
  for (let k = 0; k < 4; k++) { const p = isectLines(lines[(k + 3) % 4], lines[k]); if (!p) return null; out.push([Math.min(w - 1, Math.max(0, p[0])), Math.min(h - 1, Math.max(0, p[1]))]); }
  return out;
}
function score(A, q) {
  const { w, h } = A, n = w * h;
  if (!convexQuad(q)) return null;
  const area = polyArea(q) / n; if (area < 0.05 || area > 0.997) return null;
  const P0 = proj(A, q), sides = [];
  let borders = 0;
  for (let k = 0; k < 4; k++) {
    const p = q[k], r = q[(k + 1) % 4], b = onBorder(p, r, w, h, 2.5), dx = r[0] - p[0], dy = r[1] - p[1], len = Math.sqrt(dx * dx + dy * dy) || 1, nx = dy / len, ny = -dx / len;
    const K = 36, P = b ? P0 : proj(A, q, k), C = P.c; let sup = 0, farOk = 0;
    const far = [0.02, 0.035, 0.05].map(f => f * Math.max(w, h));
    for (let i = 0; i < K; i++) {
      const t = 0.04 + 0.92 * i / (K - 1), bx = p[0] + dx * t, by = p[1] + dy * t;
      if (b) {   // Bildrand als Seite nur, wenn dort wirklich Papier anliegt
        const v = [3, 0.6 * far[0], far[0], far[1]].map(o => pval(A, P, bx - nx * o, by - ny * o) > 0.7 * C);
        if (v[0] && v.filter(Boolean).length >= 3) sup++; continue;
      }
      const pr = probe(A, bx, by, nx, ny, 1.5, 0.5, P);
      if (pr.D > Math.max(0.8, 0.08 * C)) sup++;
      // weiter draußen muss Untergrund sein (sonst ist es z. B. eine Textzeile oder Tabellenlinie)
      const fv = far.map(o => { const x = bx + nx * o, y = by + ny * o; return x < 0 || y < 0 || x >= w || y >= h ? -1 : pval(A, P, x, y); }).sort((a, b) => a - b);
      if (fv[1] < P.ref) farOk++;
    }
    sup /= K;
    if (b) { borders++; sides.push(0.8 * sup * (1 - innerEdge(A, q, k))); continue; }
    const fo = Math.min(1, farOk / K / 0.8);
    // schwache Kante: Stufe Papier -> Untergrund über die ganze Seitenlänge gemittelt (Vorzeichen-Konsistenz und t-Wert)
    const L = Math.max(lineStep(A, P, p, dx, dy, nx, ny), localStep(A, p, dx, dy, nx, ny, 0.05, 0.95, P), chromaStep(A, p, dx, dy, nx, ny), 0.8 * Math.max(0, 1 - C / 30) * valleyStep(A, p, dx, dy, nx, ny));
    sides.push(Math.max(sup * fo * Math.min(1, C / 20) ** 0.5, L * fo));
  }
  if (borders >= 3) return null;
  const mean = (sides[0] + sides[1] + sides[2] + sides[3]) / 4, mn = Math.min(...sides);
  // Form: Winkel, Gegenseiten, Seitenverhältnis
  let geo = 1;
  const len = k => Math.hypot(q[(k + 1) % 4][0] - q[k][0], q[(k + 1) % 4][1] - q[k][1]);
  for (let k = 0; k < 4; k++) {
    const a = q[(k + 3) % 4], b = q[k], c = q[(k + 1) % 4], v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const ang = Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / ((Math.hypot(...v1) * Math.hypot(...v2)) || 1)))) * 180 / Math.PI;
    const dev = Math.abs(ang - 90); if (dev > 30) geo *= Math.max(0.2, 1 - (dev - 30) / 30);
  }
  const r1 = Math.max(len(0), len(2)) / (Math.min(len(0), len(2)) || 1), r2 = Math.max(len(1), len(3)) / (Math.min(len(1), len(3)) || 1);
  if (!borders) { if (r1 > 1.5) geo *= Math.max(0.3, 1 - (r1 - 1.5)); if (r2 > 1.5) geo *= Math.max(0.3, 1 - (r2 - 1.5)); }
  const asp = Math.max(len(0) + len(2), len(1) + len(3)) / (Math.min(len(0) + len(2), len(1) + len(3)) || 1);
  if (!borders && asp > 3.5) geo *= 0.5;
  // Seitenverhältnis: A4/Letter/A5 hoch oder quer, Belege länger; quadratische Flächen sind meist Textblöcke oder Tabellen
  if (!borders) { const ar = asp; geo *= ar < 1.15 ? 0.75 : ar < 1.25 ? 0.9 : 1; }
  const C = P0.c, contrast = Math.min(1, Math.max(0, C / 25));
  // eine Seite ganz ohne Kante: eher Textblock, Teilfläche oder Schattenkante als das Blatt
  const conf = mean * (0.6 + 0.4 * mn) * geo * (0.7 + 0.3 * contrast) * Math.min(1, 0.4 + 4 * mn);
  return { conf, rank: conf * Math.pow(area, 0.15), mean, mn, C, area, borders, sides };
}

const inside = (q, Q) => q.every(p => { for (let k = 0; k < 4; k++) { const a = Q[k], b = Q[(k + 1) % 4]; if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < -2 * Math.hypot(b[0] - a[0], b[1] - a[1])) return false; } return true; });
/* Streifen zwischen großem Viereck Q und kleinerem q: Farbe (Median) näher am Untergrund außerhalb von Q als am Papier in q? */
function bandIsBackground(A, Q, q) {
  const { w, h, ch } = A, st = Math.max(2, Math.round(Math.max(w, h) / 90)), band = [[], [], []];
  const dist = (p, P) => { let m = Infinity; for (let k = 0; k < 4; k++) { const a = P[k], b = P[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1]; m = Math.min(m, (dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / (Math.hypot(dx, dy) || 1)); } return m; };   // >0 innen
  const m = 0.006 * Math.max(w, h);
  for (let y = st / 2; y < h; y += st) for (let x = st / 2; x < w; x += st) {
    const p = [x, y]; if (dist(p, Q) > m && dist(p, q) < -m) for (let c = 0; c < 3; c++) band[c].push(bil(ch[c], w, h, x, y));
  }
  if (band[0].length < 30) return false;
  const PQ = proj(A, Q), mb = band.map(median), po = PQ.pout, pi = proj(A, q).pin;
  if (PQ.c < 30) return false;   // heller Grund: Farbe trennt Papier und Untergrund nicht sicher genug
  const dOut = Math.hypot(...mb.map((v, c) => v - po[c])), dIn = Math.hypot(...mb.map((v, c) => v - pi[c]));
  const chr = v => { const k = 100 / ((v[0] + v[1] + v[2]) / 3 + 10); return [(v[0] - v[2]) * k, (v[0] + v[2] - 2 * v[1]) * 0.5 * k]; };   // wie A.cc
  const cb = chr(mb), co = chr(po), ci = chr(pi), cOut = Math.hypot(cb[0] - co[0], cb[1] - co[1]), cIn = Math.hypot(cb[0] - ci[0], cb[1] - ci[1]);
  return dIn > 0.5 * PQ.c && (dOut < 0.5 * dIn || (cIn > 8 && cOut < 0.3 * cIn));   // Farbton hilft bei Lichtreflex auf dem Streifen
}
/* Hauptfunktion: RGBA-Pixel des Analysebilds -> { quad, conf, src, info } oder quad null */
function half(px, w, h) {
  const w2 = w >> 1, h2 = h >> 1, o = new Uint8ClampedArray(w2 * h2 * 4);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    const i = ((2 * y) * w + 2 * x) * 4, j = (y * w2 + x) * 4;
    for (let c = 0; c < 3; c++) o[j + c] = (px[i + c] + px[i + 4 + c] + px[i + w * 4 + c] + px[i + w * 4 + 4 + c] + 2) >> 2;
    o[j + 3] = 255;
  }
  return { px: o, w: w2, h: h2 };
}
export function findQuad(px, w, h) {
  const T = [performance.now()];
  const A = prepare(px, w, h, false), sm = half(px, w, h), B = prepare(sm.px, sm.w, sm.h), kx = w / sm.w, ky = h / sm.h;
  T.push(performance.now());
  const R0 = Math.round(0.03 * Math.max(B.w, B.h));
  const cands = [];
  for (const g of [borderCandidates, floodCandidates, maskCandidates, lineCandidates, scanCandidates]) cands.push(...g(B));
  T.push(performance.now());
  // erst grob im kleinen Bild anpassen, gleiche Ergebnisse zusammenfassen, dann fein im großen Bild
  const near = (a, b, tol) => a.every((p, i) => Math.abs(p[0] - b[i][0]) + Math.abs(p[1] - b[i][1]) < tol);
  const seen = [], coarse = [];
  for (const c of cands) {
    if (seen.some(s => near(s, c.q, 3))) continue;
    seen.push(c.q);
    const qb = refine(B, c.q, [R0, Math.max(2, R0 / 3), 1.5]);
    if (!coarse.some(o => near(o.qb, qb, 2))) coarse.push({ qb, c });
  }
  // Vorauswahl mit Bewertung im kleinen Bild, nur die besten fein anpassen
  for (const o of coarse) { const sb = score(B, o.qb); o.pre = sb ? sb.rank : -1; }
  const top = coarse.filter(o => o.pre > 0).sort((a, b) => b.pre - a.pre).slice(0, 10);
  T.push(performance.now());
  const done = [];
  for (const { qb, c } of top) {
    const q = refine(A, qb.map(p => [p[0] * kx, p[1] * ky]), [3, 1.5]), s = score(A, q);
    if (s) done.push({ ...s, q, src: c.src });
  }
  // unsicherer Spitzenkandidat: schwache Kanten nachführen (helles Blatt auf hellem Grund)
  for (const d of done.slice().sort((a, b) => b.rank - a.rank).slice(0, 1)) {
    if (d.conf >= 0.6) continue;
    const q = snapWeak(A, d.q, Math.round(0.04 * Math.max(A.w, A.h))), s = q && convexQuad(q) ? score(A, q) : null;
    if (s && s.conf > d.conf) done.push({ ...s, q, src: d.src });
  }
  let best = done.reduce((a, b) => (!a || b.rank > a.rank ? b : a), null);
  // Untergrund mitgenommen? Liegt ein guter kleinerer Kandidat im besten und sieht der Streifen dazwischen wie der
  // Untergrund aus (nicht wie das Papier), ist der kleinere das Blatt (z. B. Tischplatte bis zur Tischkante)
  for (let it = 0; best && it < 2; it++) {
    const inner = done.filter(d => d !== best && d.conf >= Math.max(0.6, 0.85 * best.conf) && d.area < 0.97 * best.area && inside(d.q, best.q) && bandIsBackground(A, best.q, d.q));
    if (!inner.length) break;
    best = inner.reduce((a, b) => (b.rank > a.rank ? b : a));
  }
  T.push(performance.now());
  const ms = T.slice(1).map((t, i) => Math.round(t - T[i])).join("/");
  if (!best) return { quad: null, conf: 0, src: "", info: `${cands.length} Kandidaten, keiner passt (${ms} ms)` };
  return { quad: best.q, conf: best.conf, src: best.src, info: `${best.src}, Sicherheit ${best.conf.toFixed(2)}, Kontrast ${Math.round(best.C)}, ${coarse.length}/${cands.length} Kandidaten (${ms} ms)` };
}
/* vorgegebene Ecken (Analysebild-Pixel) an die nächstgelegenen Blattkanten anlegen */
export function refineQuadPx(px, w, h, q) {
  const A = prepare(px, w, h, false), sm = half(px, w, h), B = prepare(sm.px, sm.w, sm.h, false), kx = w / sm.w, ky = h / sm.h;
  const R0 = Math.round(0.03 * Math.max(B.w, B.h)), qs = sortQuad(q.map(p => p.slice()));
  const qb = refine(B, qs.map(p => [p[0] / kx, p[1] / ky]), [R0, Math.max(2, R0 / 3), 1.5]);
  return refine(A, qb.map(p => [p[0] * kx, p[1] * ky]), [3, 1.5]);
}
