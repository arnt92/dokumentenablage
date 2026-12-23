/* Service Worker: App-Hülle und Bibliotheken für den Betrieb ohne Netz.
   APP_VERSION und VENDOR_VERSION setzt "node tools/version.mjs". */
const APP_VERSION = "5694785176";
const VENDOR_VERSION = "13ebbd3b8d";
const APP = "da-app-" + APP_VERSION, VENDOR = "da-vendor-" + VENDOR_VERSION;

const SHELL = [
  "./", "index.html", "config.js", "manifest.webmanifest", "css/app.css",
  "js/ai.js", "js/auth.js", "js/crop.js", "js/dupcheck.js", "js/fileindex.js", "js/filing.js", "js/graph.js", "js/hash.js", "js/intake.js", "js/main.js",
  "js/names.js", "js/ocr.js", "js/pdfutil.js", "js/quad.js", "js/rules.js", "js/settings.js", "js/similar.js", "js/stack.js", "js/store.js", "js/ui.js", "js/views.js",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"
];
const LIBS = [
  "vendor/msal/msal-browser.min.js", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs",
  "vendor/tesseract/tesseract.esm.min.js", "vendor/tesseract/worker.min.js", "vendor/tesseract/lang/deu.traineddata.gz",
  "vendor/anthropic/anthropic-sdk.mjs"
];
/* Nur den Rechenkern vorab laden, den tesseract.js auf diesem Gerät wählt (gleiche Prüfung wie wasm-feature-detect) */
function core() {
  const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  const relaxed = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]));
  return `vendor/tesseract/core/tesseract-core-${relaxed ? "relaxedsimd-" : simd ? "simd-" : ""}lstm.wasm.js`;
}
const fresh = u => new Request(u, { cache: "reload" });

self.addEventListener("install", e => e.waitUntil((async () => {
  await (await caches.open(APP)).addAll(SHELL.map(fresh));
  const vendor = await caches.open(VENDOR);
  for (const u of [...LIBS, core()]) if (!await vendor.match(u)) await vendor.add(fresh(u));
})()));

self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("da-") && k !== APP && k !== VENDOR) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("message", e => {
  if (e.data === "skipWaiting") self.skipWaiting();
  if (e.data === "version") e.ports[0]?.postMessage(APP_VERSION);
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const isVendor = url.pathname.startsWith(scope.pathname + "vendor/");
  e.respondWith((async () => {
    const cache = await caches.open(isVendor ? VENDOR : APP);
    /* Die Seite selbst auch bei angehängten Parametern (z. B. nach der Anmeldung) aus dem Speicher */
    const hit = await cache.match(e.request.mode === "navigate" && url.pathname === scope.pathname ? "./" : e.request, { ignoreSearch: e.request.mode === "navigate" });
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok && isVendor) cache.put(e.request, res.clone());
    return res;
  })());
});
