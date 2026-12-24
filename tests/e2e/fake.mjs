/* Testumgebung: statischer Server, nachgebautes OneDrive (Graph), Anmeldung und Claude API. Nur Musterdaten. */
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { quickXor } from "../../js/hash.js";

const require = createRequire(import.meta.url);
export const { chromium, devices } = (() => { try { return require("playwright"); } catch { return require("/opt/node22/lib/node_modules/playwright"); } })();
export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const SHOTS = process.env.SHOTS_DIR || join(ROOT, "tests", "shots");
export const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".gz": "application/gzip" };

export async function serve() {
  const server = createServer(async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (!p.startsWith("/dokumentenablage/")) { res.writeHead(404).end(); return; }
      p = p.slice("/dokumentenablage".length); if (p.endsWith("/")) p += "index.html";
      const body = await readFile(join(ROOT, normalize(p)));
      res.writeHead(200, { "Content-Type": TYPES[extname(p)] || "application/octet-stream", "Cache-Control": "max-age=600" }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://localhost:${server.address().port}/dokumentenablage/` };
}

export class Drive {
  constructor() {
    this.items = new Map(); this.n = 0; this.log = []; this.failures = []; this.sessions = {};
    this.root = this.add(null, "root", { folder: true, id: "root" });
  }
  add(parent, name, { folder = false, content = null, id } = {}) {
    const it = { id: id || "id" + (++this.n), name, parent: parent?.id || null, folder, content, v: 1 };
    this.items.set(it.id, it); return it;
  }
  child(parent, name) { return [...this.items.values()].find(i => i.parent === parent.id && i.name.toLowerCase() === name.toLowerCase()); }
  mkdirp(path) { let p = this.root; for (const s of path.split("/")) p = this.child(p, s) || this.add(p, s, { folder: true }); return p; }
  put(path, content) { const segs = path.split("/"), name = segs.pop(), dir = segs.length ? this.mkdirp(segs.join("/")) : this.root; return this.add(dir, name, { content: Buffer.from(content) }); }
  byPath(path) { let p = this.root; for (const s of path.split("/").filter(Boolean)) { p = this.child(p, s); if (!p) return null; } return p; }
  pathOf(it) { return it.parent ? [this.pathOf(this.items.get(it.parent)), it.name].filter(Boolean).join("/") : ""; }
  json(path) { const it = this.byPath(path); return it && JSON.parse(it.content.toString()); }
  files(prefix) { return [...this.items.values()].filter(i => !i.folder).map(i => this.pathOf(i)).filter(p => p.startsWith(prefix)).sort(); }
  meta(i) {
    const base = { id: i.id, name: i.name, eTag: `"${i.id},${i.v}"`, parentReference: { id: i.parent } };
    if (i.folder) return { ...base, folder: {}, size: 0 };
    return { ...base, size: i.content.length, cTag: `"c:${i.id},${quickXor(i.content)}"`, file: { hashes: { quickXorHash: quickXor(i.content) } }, webUrl: "https://onedrive.live.com/x/" + i.id, "@microsoft.graph.downloadUrl": "https://public.test.1drv.com/dl/" + i.id };
  }

  async handle(route) {
    const req = route.request(), url = new URL(req.url()), method = req.method();
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    const send = (status, body) => route.fulfill({ status, headers: { ...cors, "Content-Type": "application/json" }, body: body === undefined ? "" : JSON.stringify(body) });
    const error = (status, code) => send(status, { error: { code, message: code } });
    if (method === "OPTIONS") return send(204);
    if (this.badAuth && req.headers().authorization === this.badAuth) return error(401, "InvalidAuthenticationToken");   // Anmeldung abgelaufen
    if (this.onRequest) await this.onRequest({ method, url });   // Testhaken: z. B. Datei kurz vor dem Verschieben ändern
    if (url.pathname === "/v1.0/me") return send(200, { id: this.meId || "fakeowner0001" });
    if (url.hostname.endsWith("1drv.com")) return route.fulfill({ status: 200, headers: { ...cors, "Content-Type": "application/octet-stream" }, body: this.items.get(url.pathname.split("/").pop()).content });
    const path = decodeURIComponent(url.pathname).replace(/^\/v1\.0\/me\/drive\//, ""), body = req.postDataBuffer();
    this.log.push({ method, path, auth: req.headers().authorization || "" });
    const f = this.failures.findIndex(x => x.method === method && x.match.test(path));
    if (f >= 0) { const [x] = this.failures.splice(f, 1); return error(x.status, "serviceNotAvailable"); }
    const newFile = (parentId, name) => {
      const parent = this.items.get(parentId); if (!parent) return error(404, "itemNotFound");
      if (this.child(parent, name)) return error(409, "nameAlreadyExists");
      return send(201, this.meta(this.add(parent, name, { content: body })));
    };
    let m;
    if (url.hostname === "api.onedrive.com") {   // Upload-Sitzung: Blöcke einsammeln
      const s = this.sessions[url.pathname], [, from, to, total] = /bytes (\d+)-(\d+)\/(\d+)/.exec(req.headers()["content-range"]).map(Number);
      s.parts.push(body); s.ranges.push([from, to]);
      if (to + 1 < total) return send(202, { nextExpectedRanges: [`${to + 1}-`] });
      return send(201, this.meta(this.add(this.items.get(s.parent), s.name, { content: Buffer.concat(s.parts) })));
    }
    if ((m = /^items\/([^/:]+):\/(.+):\/createUploadSession$/.exec(path))) {
      const key = "/up/" + (++this.n);
      this.sessions[key] = { parent: m[1], name: m[2], parts: [], ranges: [] };
      return send(200, { uploadUrl: "https://api.onedrive.com" + key });
    }
    if (path === "root") return send(200, this.meta(this.root));
    if ((m = /^root:\/(.*)$/.exec(path))) { const it = this.byPath(m[1]); return it ? send(200, this.meta(it)) : error(404, "itemNotFound"); }
    if ((m = /^items\/([^/:]+):\/(.+):\/content$/.exec(path)) && method === "PUT") return newFile(m[1], m[2]);
    if ((m = /^items\/([^/:]+)\/content$/.exec(path)) && method === "PUT") {
      const it = this.items.get(m[1]);
      if (req.headers()["if-match"] !== `"${it.id},${it.v}"`) return error(412, "resourceModified");
      it.content = body; it.v++; return send(200, this.meta(it));
    }
    if ((m = /^items\/([^/]+)\/children$/.exec(path))) {
      const parent = this.items.get(m[1]); if (!parent) return error(404, "itemNotFound");
      if (method === "POST") {
        const { name } = req.postDataJSON();
        return this.child(parent, name) ? error(409, "nameAlreadyExists") : send(201, this.meta(this.add(parent, name, { folder: true })));
      }
      /* zwei Einträge je Seite, damit das Blättern mitgeprüft wird */
      const all = [...this.items.values()].filter(i => i.parent === parent.id), skip = +url.searchParams.get("skip") || 0;
      return send(200, { value: all.slice(skip, skip + 2).map(i => this.meta(i)), ...(skip + 2 < all.length ? { "@odata.nextLink": `https://graph.microsoft.com/v1.0/me/drive/items/${parent.id}/children?skip=${skip + 2}` } : {}) });
    }
    if ((m = /^items\/([^/]+)\/delta$/.exec(path))) {
      const under = i => i && (i.id === m[1] || under(this.items.get(i.parent)));
      const all = [...this.items.values()].filter(under).map(i => this.meta(i));
      const since = url.searchParams.get("token");
      const known = since ? JSON.parse(Buffer.from(since, "base64url")) : [];
      const gone = known.filter(id => !this.items.has(id)).map(id => ({ id, deleted: {} }));
      const token = Buffer.from(JSON.stringify(all.map(i => i.id))).toString("base64url");
      return send(200, { value: [...all, ...gone], "@odata.deltaLink": `https://graph.microsoft.com/v1.0/me/drive/items/${m[1]}/delta?token=${token}` });
    }
    if ((m = /^items\/([^/]+)$/.exec(path))) {
      const it = this.items.get(m[1]); if (!it) return error(404, "itemNotFound");
      if (method === "DELETE") { this.items.delete(it.id); return send(204); }
      if (method === "PATCH") {
        const im = req.headers()["if-match"];
        if (im && im !== `"${it.id},${it.v}"`) return error(412, "resourceModified");
        const p = req.postDataJSON(), dest = this.items.get(p.parentReference.id), clash = this.child(dest, p.name);
        if (clash && clash !== it) return error(409, "nameAlreadyExists");
        it.parent = dest.id; it.name = p.name; it.v++; return send(200, this.meta(it));
      }
      return send(200, this.meta(it));
    }
    return error(400, "unbekannt: " + method + " " + path);
  }
}

/* Anmeldung: MSAL läuft echt, nur der Microsoft-Server ist nachgebaut */
function loginMock(state) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  return async route => {
    const url = new URL(route.request().url()), cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    const json = body => route.fulfill({ status: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const base = "https://login.microsoftonline.com/consumers", tid = "9188040d-6c67-4c5b-b112-36a304b66dad";
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.endsWith("openid-configuration")) return json({ authorization_endpoint: base + "/oauth2/v2.0/authorize", token_endpoint: base + "/oauth2/v2.0/token", end_session_endpoint: base + "/oauth2/v2.0/logout", issuer: `https://login.microsoftonline.com/${tid}/v2.0`, jwks_uri: base + "/discovery/v2.0/keys" });
    if (url.pathname.includes("/discovery/instance")) return json({ tenant_discovery_endpoint: base + "/v2.0/.well-known/openid-configuration", metadata: [] });
    if (url.pathname.endsWith("/authorize")) {
      const q = url.searchParams;
      if (state.expired && q.get("prompt") === "none") {   // abgelaufen: stille Anmeldung im Rahmen scheitert
        const t = q.get("redirect_uri") + "#" + new URLSearchParams({ error: "login_required", error_description: "AADSTS50058", state: q.get("state") });
        return route.fulfill({ status: 200, contentType: "text/html", body: `<script>location.replace(${JSON.stringify(t)})</script>` });
      }
      state.authorize = Object.fromEntries(q);
      const target = q.get("redirect_uri") + "#" + new URLSearchParams({ code: "testcode", state: q.get("state"), client_info: b64({ uid: "uid1", utid: tid }) });
      return route.fulfill({ status: 200, contentType: "text/html", body: `<script>location.replace(${JSON.stringify(target)})</script>` });
    }
    if (url.pathname.endsWith("/token")) {
      const grant = new URLSearchParams(route.request().postData() || "").get("grant_type");
      if (state.expired && grant === "refresh_token") return route.fulfill({ status: 400, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ error: "invalid_grant", error_description: "AADSTS700084: The refresh token was issued to a single page app (SPA), and therefore has a fixed, limited lifetime", error_codes: [700084] }) });
      if (state.expired && grant === "authorization_code") { state.expired = false; state.gen = (state.gen || 0) + 1; }
      const now = Math.floor(Date.now() / 1000);
      const id = b64({ alg: "none" }) + "." + b64({ aud: CLIENT_ID, iss: `https://login.microsoftonline.com/${tid}/v2.0`, iat: now, nbf: now, exp: now + 3600, sub: "s", oid: "o", tid, ver: "2.0", preferred_username: "muster@example.com", name: "Muster", nonce: state.authorize.nonce }) + ".x";
      return json({ token_type: "Bearer", scope: "Files.ReadWrite User.Read openid profile", expires_in: 3600, ext_expires_in: 3600, access_token: "testtoken" + (state.gen || ""), refresh_token: "testrefresh", id_token: id, client_info: b64({ uid: "uid1", utid: tid }) });
    }
    return route.fulfill({ status: 404 });
  };
}

export async function open({ browser, url, drive, mobile = true, anthropic, storage = {}, serviceWorkers = "block", allowedAccounts = [] }) {
  const context = await browser.newContext({ ...(mobile ? devices["iPhone 14"] : { viewport: { width: 1200, height: 850 } }), locale: "de-DE", serviceWorkers });
  const state = { authorize: null, errors: [], ai: [], expired: false, gen: 0 };
  /* Anmeldung läuft ab: Graph lehnt das bisherige Token ab, Erneuerung scheitert, bis man sich neu anmeldet */
  state.expire = () => { state.expired = true; drive.badAuth = "Bearer testtoken" + (state.gen || ""); };
  await context.route("https://login.microsoftonline.com/**", loginMock(state));
  await context.route("https://graph.microsoft.com/**", r => drive.handle(r));
  await context.route("https://public.test.1drv.com/**", r => drive.handle(r));
  await context.route("https://api.onedrive.com/**", r => drive.handle(r));
  await context.route("https://api.anthropic.com/**", async route => {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const req = { headers: route.request().headers(), body: route.request().postDataJSON() };
    state.ai.push(req);
    const r = anthropic ? anthropic(req) : { status: 500, body: {} };
    return route.fulfill({ status: r.status, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(r.body) });
  });
  // Tests laufen immer mit leerer Vorbelegung, damit der Einrichtungs-Bildschirm geprüft wird.
  await context.route("**/config.js", route => route.fulfill({ status: 200, contentType: "text/javascript", body: `export default { clientId: "", allowedAccounts: ${JSON.stringify(allowedAccounts)} };` }));
  await context.addInitScript(s => { try { if (!sessionStorage.getItem("seeded")) { for (const [k, v] of Object.entries(s)) localStorage.setItem("da_" + k, JSON.stringify(v)); sessionStorage.setItem("seeded", "1"); } } catch { /* fremder Rahmen (Anmeldeseite) */ } }, storage);
  const page = await context.newPage();
  page.on("pageerror", e => state.errors.push(String(e)));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) state.errors.push(m.text()); if (process.env.DEBUG_PAGE) console.log("[page]", m.type(), m.text()); });
  await page.goto(url);
  return { context, page, state };
}
export async function shot(page, name) { await mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, name + ".png"), scale: process.env.SHOT_SCALE === "css" ? "css" : "device" }); }

export async function setupAndLogin(page) {
  await page.getByLabel("Client-ID", { exact: true }).fill(CLIENT_ID);
  await page.getByRole("button", { name: "Speichern" }).click();
  await page.getByRole("button", { name: "Bei Microsoft anmelden" }).click();
  await page.waitForFunction(() => Object.keys(localStorage).some(k => k.includes("accesstoken")), null, { timeout: 30000 });
  await page.getByRole("heading", { name: "Dokument ablegen" }).waitFor();
}

/* Testbild: Briefseite mit deutschem Text; als "Foto" schräg auf dunklem Tisch */
export async function letterImage(page, lines, { photo = false } = {}) {
  const data = await page.evaluate(({ lines, photo }) => {
    const sheet = document.createElement("canvas"); sheet.width = 1240; sheet.height = 1754;
    const x = sheet.getContext("2d"); x.fillStyle = "#fbfbf8"; x.fillRect(0, 0, 1240, 1754); x.fillStyle = "#111";
    lines.forEach(([t, px, py, size]) => { x.font = `${size || 34}px DejaVu Sans, Arial, sans-serif`; x.fillText(t, px, py); });
    if (!photo) return sheet.toDataURL("image/jpeg", 0.92);
    const c = document.createElement("canvas"); c.width = 1700; c.height = 2300;
    const y = c.getContext("2d"); y.fillStyle = "#3a2f28"; y.fillRect(0, 0, 1700, 2300);
    y.translate(850, 1150); y.rotate(0.04); y.drawImage(sheet, -620, -877);
    return c.toDataURL("image/jpeg", 0.92);
  }, { lines, photo });
  return Buffer.from(data.split(",")[1], "base64");
}
export const LETTER = [
  ["Musterwerke Energie GmbH", 90, 130, 46], ["Am Hang 1, 00000 Musterstadt", 90, 185, 30], ["service@musterwerke.example", 90, 230, 30],
  ["Datum: 12.03.2026", 830, 330], ["Kundennummer: 4711-0815", 90, 440],
  ["Rechnung Nr. 2026-100", 90, 560, 44], ["Sehr geehrte Damen und Herren,", 90, 660], ["für die Lieferung von Strom berechnen wir Ihnen", 90, 720],
  ["den folgenden Rechnungsbetrag: 123,45 Euro.", 90, 770], ["Mit freundlichen Grüßen", 90, 900], ["Ihre Musterwerke", 90, 950]
];
export const RULES = { version: 1, absender: [{ id: "a-musterwerke", name: "Musterwerke", ordner: "06_Wohnen/Musterwerke", erkennung: { alle: [], eines: ["Musterwerke Energie"], iban: [], nicht: [] }, dokumentarten: {}, standardArt: "Schreiben", gelernt: 0 }], dokumentarten: {}, ordnerHinweise: [] };

export function sampleDrive({ rules = true } = {}) {
  const d = new Drive();
  for (const p of ["_Eingang", "03_Finanzen/Musterbank", "06_Wohnen/Miete", "01_Gesundheit"]) d.mkdirp("00_Dokumente_/" + p);
  if (rules) d.put("Apps/Dokumentenablage/regeln.json", JSON.stringify(RULES));
  return d;
}
/* Kleines PDF mit Textebene */
export function textPdf(lines) {
  const content = "BT /F1 12 Tf " + lines.map((l, i) => `1 0 0 1 50 ${780 - i * 20} Tm (${l.replace(/[()\\]/g, "\\$&")}) Tj`).join(" ") + " ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>", `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
export const PDF_LINES = ["Musterwerke Energie GmbH", "Datum: 05.02.2026", "Kundennummer: 4711-0815", "Rechnung Nr. 2026-7", "Sehr geehrte Damen und Herren,", "wir berechnen Ihnen den Rechnungsbetrag von 10,00 Euro fuer Strom."];
