/* Randerkennung (js/quad.js) mit künstlichen Handyfotos: Blatt mit Textzeilen, perspektivisch, auf verschiedenen Untergründen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { findQuad, refineQuadPx } from "../../js/quad.js";

function rng(seed) { let x = seed >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296); }
/* Homographie Einheitsquadrat -> Viereck (OL, OR, UR, UL) und zurück */
function homography(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  const m = [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
  const inv = [m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4], m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5], m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]];
  return (x, y) => { const w = inv[6] * x + inv[7] * y + inv[8]; return [(inv[0] * x + inv[1] * y + inv[2]) / w, (inv[3] * x + inv[4] * y + inv[5]) / w]; };
}
const BG = {
  holz: (x, y, r) => { const g = 0.5 + 0.5 * Math.sin(x / 7 + 3 * Math.sin(y / 60) + 0.6 * Math.sin(y / 13)); return [130 + 50 * g, 85 + 35 * g, 50 + 20 * g].map(v => v * (0.95 + 0.1 * r)); },
  dunkel: (x, y, r) => [55, 55, 60].map(v => v * (0.9 + 0.2 * r)),
  hellgrau: (x, y, r) => [178, 178, 174].map(v => v * (0.96 + 0.08 * r)),
  weiss: (x, y, r) => [212, 212, 214].map(v => v * (0.98 + 0.04 * r)),
  stoff: (x, y, r) => ((Math.floor(x / 14) + Math.floor(y / 14)) % 2 ? [180, 50, 60] : [228, 222, 212]).map(v => v * (0.9 + 0.1 * r)),
  // heller Steppstoff mit Waffelmuster (wie das Problemfoto vom iPhone), Papier leicht bläulich
  // weißer Tisch / weißes Laken: Untergrund fast so hell wie das Papier (oder heller), Kante nur als Hauch
  weissglatt: (x, y, r) => [241, 241, 243].map(v => v * (0.99 + 0.02 * r)),
  laken: (x, y, r) => [250, 250, 251].map(v => v * (0.985 + 0.015 * r - 0.03 * Math.abs(Math.sin(x / 40 + y / 90)) ** 8)),
  matratze: (x, y, r) => { const c = (x % 6 < 3.5) && ((y + (Math.floor(x / 6) % 2) * 3) % 6 < 3.5); const v = 190 * (0.8 + (c ? 0.17 : 0) + 0.1 * r); return [v, v, v * 0.98]; },
  // helles Holz bei warmem Kunstlicht, Lichtreflex rechts neben dem Blatt (Holz dort heller als das Papier), unten Tischkante
  holzhell: (x, y, r) => {
    if (y > 575 + 0.02 * x) return [40, 38, 36].map(v => v * (0.95 + 0.1 * r));
    const g = 0.9 + 0.07 * Math.sin(y / 2.5 + 3 * Math.sin(x / 70)) + 0.05 * Math.sin(y / 11 + x / 300) + 0.06 * r;
    return [176, 154, 124].map(v => v * g * (1 + 0.6 * Math.exp(-((x - 445) ** 2 / 1500 + (y - 330) ** 2 / 30000))));
  },
};
function photo({ w = 640, h = 480, bg, quad, paper = [246, 246, 242], light = 0.25, finger = false, shadow = 0, seed = 1 }) {
  const R = rng(seed), px = new Uint8ClampedArray(w * h * 4), inv = homography(quad);
  const ink = (u, v) => {
    if (u < 0.08 || u > 0.92 || v < 0.06 || v > 0.94) return false;
    if (v < 0.1) return u < 0.5;                                        // Kopfzeile
    if (v > 0.5 && v < 0.66) return (v * 200) % 10 < 0.5 || (u * 100) % 28 < 0.4;   // Tabelle mit dünnen Linien
    return (v * 60) % 1 < 0.35 && u < 0.3 + 0.6 * Math.abs(Math.sin(Math.floor(v * 60) * 1.7));   // Textzeilen
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let cover = 0, dark = 0;
    for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const [u, v] = inv(x + ox, y + oy);
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) { cover++; if (ink(u, v)) dark++; }
    }
    const r = R(), f = cover / 4, t = dark / 4;
    let b = BG[bg](x, y, r);
    if (shadow && !cover) {   // feiner Schatten nur an der rechten Blattkante
      const [u, v] = inv(x + 0.5, y + 0.5); if (u > 1 && u < 1.015 && v > 0 && v < 1) b = b.map(c => c * (1 - shadow));
    }
    const p = paper.map(v => v * (1 - 0.82 * t / (f || 1)));
    let c = b.map((v, i) => v * (1 - f) + p[i] * f);
    const L = 1 + light * ((x / w - 0.5) * 0.8 + (y / h - 0.5) * 0.6);
    if (finger) { const dx = x - finger[0], dy = y - finger[1]; if (dx * dx / 400 + dy * dy / 1600 < 1) c = [215, 160, 130]; }
    const i = (y * w + x) * 4;
    px[i] = c[0] * L + (R() - 0.5) * 8; px[i + 1] = c[1] * L + (R() - 0.5) * 8; px[i + 2] = c[2] * L + (R() - 0.5) * 8; px[i + 3] = 255;
  }
  return { px, w, h };
}
function check(name, opts, expect = opts.quad) {
  test(name, () => {
    const img = photo(opts), t0 = performance.now(), r = findQuad(img.px, img.w, img.h), ms = performance.now() - t0;
    assert.ok(r.quad, "kein Viereck: " + r.info);
    const diag = Math.hypot(img.w, img.h), err = Math.max(...expect.map((p, i) => Math.hypot(p[0] - r.quad[i][0], p[1] - r.quad[i][1]))) / diag;
    assert.ok(err <= 0.02, `Ecken ${(err * 100).toFixed(1)} % daneben (${r.info}): ${JSON.stringify(r.quad.map(p => p.map(Math.round)))}`);
    assert.ok(r.conf >= 0.35, "zu unsicher: " + r.info);
    assert.ok(ms < 3000, "zu langsam: " + Math.round(ms) + " ms");
  });
}

const tilt = [[180, 70], [455, 95], [430, 440], [150, 410]];          // Hochformat, gedreht und perspektivisch
check("dunkler Tisch, leicht schräg", { bg: "dunkel", quad: [[200, 40], [440, 50], [452, 440], [190, 432]] });
check("Holzmaserung, gedreht, mit Daumen am Rand", { bg: "holz", quad: tilt, finger: [448, 180], seed: 2 });
check("hellgrauer Tisch mit Lichtverlauf", { bg: "hellgrau", quad: tilt, light: 0.4, seed: 3 });
check("weißer Tisch, wenig Kontrast", { bg: "weiss", quad: [[170, 50], [430, 62], [445, 430], [160, 425]], seed: 4 });
check("kariertes Tuch", { bg: "stoff", quad: [[160, 80], [470, 60], [480, 420], [180, 445]], seed: 5 });
check("heller Steppstoff, bläuliches Papier (iPhone-Problemfoto)", { bg: "matratze", quad: [[200, 30], [460, 26], [462, 455], [205, 452]], paper: [226, 230, 246], light: 0.3, seed: 6 });
// Weiß auf Weiß: Papier 247, Tisch 241 bzw. Laken heller als das Papier, Kante nur als Schatten oder Farbton
check("weißes Blatt auf weißem Tisch, Schatten nur rechts", { bg: "weissglatt", quad: [[150, 40], [470, 52], [480, 450], [140, 440]], paper: [248, 247, 243], light: 0.1, shadow: 0.06, seed: 10 });
check("bläuliches Blatt auf hellerem weißem Laken", { bg: "laken", quad: [[140, 30], [480, 36], [490, 452], [130, 446]], paper: [238, 241, 250], light: 0.1, shadow: 0.04, seed: 11 });
// echte Abendfotos: Untergrund neben dem Blatt mal heller, mal dunkler (nur der Farbton trennt), Tischplatte bis zur Kante darf nicht mitgenommen werden
test("warmes Holz mit Lichtreflex und Tischkante: Blatt sicher erkannt", () => {
  const quad = [[120, 90], [400, 84], [430, 540], [90, 552]], img = photo({ w: 480, h: 640, bg: "holzhell", quad, paper: [200, 192, 180], light: 0.1, seed: 12 });
  const r = findQuad(img.px, img.w, img.h), err = Math.max(...quad.map((p, i) => Math.hypot(p[0] - r.quad[i][0], p[1] - r.quad[i][1]))) / Math.hypot(480, 640);
  assert.ok(err <= 0.02, `Ecken ${(err * 100).toFixed(1)} % daneben (${r.info}): ${JSON.stringify(r.quad.map(p => p.map(Math.round)))}`);
  assert.ok(r.conf >= 0.7, "nicht sicher: " + r.info);
});
// Blatt unten abgeschnitten: der Bildrand wird zur Seite
check("Blatt unten abgeschnitten", { bg: "holz", quad: [[190, 60], [450, 70], [462, 560], [178, 552]], seed: 7 },
  [[190, 60], [450, 70], [450 + (462 - 450) * (480 - 70) / (560 - 70), 480], [190 - (190 - 178) * (480 - 60) / (552 - 60), 480]]);

test("ohne Dokument: kein Rahmen (lieber „Kein Rand erkannt“ als ein falscher)", () => {
  for (const bg of ["holz", "matratze", "weissglatt", "laken"]) {
    const img = photo({ bg, quad: [[-10, -10], [-9, -10], [-9, -9], [-10, -9]], seed: 8 }), r = findQuad(img.px, img.w, img.h);
    assert.ok(!r.quad || r.conf < 0.35, bg + ": " + r.info);
  }
});

test("refineQuadPx legt grobe Ecken an die Kanten", () => {
  const img = photo({ bg: "dunkel", quad: tilt, seed: 9 }), rough = tilt.map(([x, y], i) => [x + (i % 2 ? 9 : -8), y + (i < 2 ? -7 : 8)]);
  const q = refineQuadPx(img.px, img.w, img.h, rough), err = Math.max(...tilt.map((p, i) => Math.hypot(p[0] - q[i][0], p[1] - q[i][1])));
  assert.ok(err < 3, "Abweichung " + err.toFixed(1) + " px");
});
