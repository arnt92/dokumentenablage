/* Robustheit: Eingang parallel geändert, Gerätespeicher voll, abgelaufene Anmeldung, Absender geändert,
   Abbrechen verwirft nichts, Drehen, Seite entfernen. Nur Musterdaten und nachgebaute Dienste. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, sampleDrive, open, shot, setupAndLogin, letterImage, textPdf, LETTER, PDF_LINES } from "./fake.mjs";

let browser, web;
before(async () => { web = await serve(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); web?.server.close(); });
const start = opts => open({ browser, url: web.url, ...opts });
const jpg = (name, buffer) => ({ name, mimeType: "image/jpeg", buffer });
const pdf = (name, buffer) => ({ name, mimeType: "application/pdf", buffer });
const T = { timeout: 180000 };
const fileInput = page => page.locator('input[type=file][multiple]').first();
const puts = drive => drive.log.filter(l => l.method === "PUT" && l.path.includes(":/") && !l.path.includes(".json"));
const withTarget = () => { const d = sampleDrive(); d.mkdirp("00_Dokumente_/06_Wohnen/Musterwerke"); return d; };
async function pdfToReview(page, bytes = textPdf(PDF_LINES)) {
  await fileInput(page).setInputFiles(pdf("r.pdf", bytes));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).waitFor({ timeout: 90000 });
}
/* Einstellungen: warten, bis „Anmeldung abgelaufen“ erscheint; notfalls „Ordner neu einlesen“ (braucht OneDrive) antippen */
async function seeExpired(page) {
  const exp = page.getByText(/^Anmeldung abgelaufen: /), btn = page.getByRole("button", { name: "Ordner neu einlesen" });
  for (let i = 0; i < 150 && !await exp.count(); i++) { if (await btn.isEnabled().catch(() => false)) await btn.click(); await page.waitForTimeout(200); }
  await exp.waitFor();
}
const idbDocs = page => page.evaluate(() => new Promise(r => { const q = indexedDB.open("dokumentenablage"); q.onsuccess = () => { const t = q.result.transaction("docs").objectStore("docs").getAll(); t.onsuccess = () => r(t.result); }; }));

test("Eingang: anderswo einsortierte Datei wird nicht wieder herausgeholt; Verschieben nur mit unverändertem eTag", T, async () => {
  const drive = withTarget();
  const a = drive.put("00_Dokumente_/_Eingang/scan1.pdf", textPdf(PDF_LINES));
  const b = drive.put("00_Dokumente_/_Eingang/scan2.pdf", textPdf(PDF_LINES.map(l => l.replace("05.02.2026", "07.02.2026").replace("2026-7", "2026-9"))));
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  await page.getByRole("button", { name: /Eingang sortieren/ }).click();
  await page.getByRole("button", { name: "Alle ablegen (2)" }).waitFor({ timeout: 90000 });
  /* anderes Gerät: scan1 wurde schon von Hand einsortiert */
  const mb = drive.byPath("00_Dokumente_/03_Finanzen/Musterbank"), ia = drive.items.get(a.id);
  ia.parent = mb.id; ia.name = "Von-Hand-sortiert.pdf"; ia.v++;
  /* Wettlauf: scan2 wird genau zwischen Prüfung und Verschieben woandershin gelegt */
  drive.onRequest = ({ method, url }) => {
    if (method === "PATCH" && url.pathname.endsWith("/items/" + b.id)) { const ib = drive.items.get(b.id); ib.parent = mb.id; ib.name = "Auch-von-Hand.pdf"; ib.v++; drive.onRequest = null; }
  };
  await page.getByRole("button", { name: "Alle ablegen (2)" }).click();
  await page.getByRole("heading", { name: "0 von 2 abgelegt" }).waitFor({ timeout: 60000 });
  assert.equal(await page.getByText("Nicht mehr im Eingang", { exact: true }).count(), 2);
  await page.getByText(/Es wurde nichts verändert/).first().waitFor();
  await shot(page, "24-eingang-nicht-mehr-da");
  assert.equal(drive.pathOf(drive.items.get(a.id)), "00_Dokumente_/03_Finanzen/Musterbank/Von-Hand-sortiert.pdf", "bleibt, wo es einsortiert wurde");
  assert.equal(drive.pathOf(drive.items.get(b.id)), "00_Dokumente_/03_Finanzen/Musterbank/Auch-von-Hand.pdf", "If-Match verhindert das Verschieben");
  const patches = drive.log.filter(l => l.method === "PATCH");
  assert.deepEqual(patches.map(p => p.path), [`items/${b.id}`], "nur ein (abgelehnter) Versuch, scan1 gar nicht");
  assert.equal(drive.files("00_Dokumente_/06_Wohnen/Musterwerke/").length, 0);
  await page.getByRole("button", { name: "Nächstes Dokument" }).click();
  await page.getByRole("heading", { name: "Dokument ablegen" }).waitFor();
  assert.equal((await idbDocs(page)).length, 0, "aus dem Stapel genommen");
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Gerätespeicher voll: deutliche Warnung, Dokument bleibt im Stapel, „Nochmal sichern“ speichert", T, async () => {
  const drive = withTarget();
  const { context, page, state } = await start({ drive, storage: { setupSeen: true } });
  await context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a) { if (this.name === "docs" && !window.__platz) throw new DOMException("voll", "QuotaExceededError"); return put.apply(this, a); };
  });
  await page.reload();
  await page.locator("input[data-cam]").first().setInputFiles(jpg("foto.jpg", await letterImage(page, LETTER, { photo: true })));
  await page.getByRole("button", { name: "Übernehmen" }).click();
  const warn = page.getByRole("alert").filter({ hasText: "Gerätespeicher voll – Fotos sind nicht gesichert, bitte zuerst ablegen oder Speicher freimachen." });
  await warn.waitFor();
  await page.getByRole("button", { name: "Weiter", exact: true }).waitFor();
  await page.waitForTimeout(400);
  await shot(page, "18-speicher-voll");
  assert.equal((await idbDocs(page)).length, 0);
  /* Weiterarbeiten: Dokument öffnen und zurück, es bleibt da */
  await page.locator(".list .item").first().click();
  await page.getByRole("alert").filter({ hasText: "Gerätespeicher voll" }).waitFor();
  await page.getByRole("button", { name: "Stapel" }).click();
  /* Speicher wieder frei: nochmal sichern */
  await page.evaluate(() => { window.__platz = true; });
  await page.getByRole("button", { name: "Nochmal sichern" }).click();
  await warn.waitFor({ state: "detached" });
  assert.equal((await idbDocs(page)).length, 1);
  await page.reload();
  await page.getByRole("button", { name: "Weiter", exact: true }).waitFor();
  assert.deepEqual(state.errors.filter(e => !/Stapel nicht gespeichert/.test(e)), []);
  await context.close();
});

test("Anmeldung abgelaufen: „Neu anmelden“ in der Fehlermeldung, danach direkt „Nochmal“; Banner und Einstellungen", T, async () => {
  const drive = withTarget();
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  await pdfToReview(page);
  state.expire();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  await page.getByRole("heading", { name: "Nicht abgelegt" }).waitFor({ timeout: 60000 });
  await page.getByText("Anmeldung abgelaufen. Bitte „Neu anmelden“ tippen und danach „Nochmal“.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Nochmal", exact: true }).count(), 0);
  await shot(page, "19-anmeldung-abgelaufen");
  await page.getByRole("button", { name: "Neu anmelden" }).click();
  /* iPhone: Weiterleitung, danach wieder in der Zusammenfassung */
  await page.getByRole("button", { name: "Nochmal", exact: true }).click({ timeout: 30000 });
  await page.getByRole("heading", { name: "Abgelegt" }).waitFor({ timeout: 30000 });
  assert.ok(drive.byPath("00_Dokumente_/06_Wohnen/Musterwerke/2026-02-05_Musterwerke_Rechnung.pdf"));
  assert.equal(puts(drive).at(-1).auth, "Bearer testtoken1", "neues Token");
  await page.getByRole("button", { name: "Nächstes Dokument" }).click();

  /* Läuft wieder ab, während die App offen ist: Einstellungen zeigen nicht mehr „Angemeldet“, Banner bietet „Neu anmelden“ */
  state.expire();
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await seeExpired(page);
  assert.equal(await page.getByText(/^Angemeldet:/).count(), 0);
  await page.waitForTimeout(4800);
  await shot(page, "20b-einstellungen-abgelaufen");
  await page.getByRole("button", { name: "Fertig" }).click();
  const banner = page.locator(".banner").filter({ hasText: "Anmeldung abgelaufen." });
  await banner.waitFor();
  await page.waitForTimeout(5000);   // Meldung unten abwarten
  await shot(page, "20-neu-anmelden-banner");
  await banner.getByRole("button", { name: "Neu anmelden" }).click();
  await page.getByRole("heading", { name: "Dokument ablegen" }).waitFor({ timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector(".banner"), null, { timeout: 30000 });
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByText(/^Angemeldet: /).waitFor();
  assert.deepEqual(state.errors.filter(e => !/401|InteractionRequired|login_required|invalid_grant|AADSTS/i.test(e)), []);
  await context.close();
});

test("Kontosperre bleibt nach „Neu anmelden“ intakt", T, async () => {
  const { createHash } = await import("node:crypto");
  const hash = id => createHash("sha256").update("dokumentenablage:" + id).digest("hex");
  const drive = withTarget(); drive.meId = "eigeneskonto01";
  const { context, page, state } = await start({ drive, allowedAccounts: [hash("eigeneskonto01")] });
  await setupAndLogin(page);
  state.expire();
  drive.meId = "fremdeskonto99";   // beim neuen Anmelden ein anderes Konto
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await seeExpired(page);
  await page.getByRole("button", { name: "Neu anmelden" }).click();
  await page.getByText("Kein Zugriff: Diese App ist nur für ihren Besitzer freigegeben.").first().waitFor({ timeout: 30000 });
  await context.close();
});

test("Absender von Hand geändert: Ordner folgt dem neuen Absender (neuer Ordner nur nach Rückfrage), Regel passt", T, async () => {
  const drive = withTarget();
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  await pdfToReview(page);
  assert.match(await page.locator(".crumb").innerText(), /06_Wohnen[\s\S]*Musterwerke/);
  await page.getByRole("button", { name: "Absender ändern" }).click();
  await page.getByRole("searchbox", { name: "Absender" }).fill("Stadtwerke Süd");
  await page.getByRole("button", { name: /^Neu:/ }).click();
  assert.match(await page.locator(".crumb").innerText(), /^06_Wohnen\s*›\s*Stadtwerke Süd\s*NEU$/);
  assert.equal(await page.locator("#fname").innerText(), "2026-02-05_Stadtwerke-Süd_Rechnung.pdf");
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  await page.getByRole("dialog").getByText("Neuer Ordner: 06_Wohnen › Stadtwerke Süd").waitFor();
  assert.equal(drive.byPath("00_Dokumente_/06_Wohnen/Stadtwerke Süd"), null, "nicht ohne Nachfrage angelegt");
  await page.getByRole("button", { name: "Anlegen & ablegen" }).click();
  await page.getByRole("heading", { name: "Abgelegt" }).waitFor({ timeout: 30000 });
  assert.ok(drive.byPath("00_Dokumente_/06_Wohnen/Stadtwerke Süd/2026-02-05_Stadtwerke-Süd_Rechnung.pdf"));
  assert.deepEqual(drive.files("00_Dokumente_/06_Wohnen/Musterwerke/"), []);
  let rules;
  for (let i = 0; i < 50 && !(rules = drive.json("Apps/Dokumentenablage/regeln.json").absender).some(r => r.name === "Stadtwerke Süd"); i++) await page.waitForTimeout(200);
  assert.equal(rules.find(r => r.name === "Stadtwerke Süd").ordner, "06_Wohnen/Stadtwerke Süd");
  assert.equal(rules.find(r => r.name === "Musterwerke").ordner, "06_Wohnen/Musterwerke", "alte Regel unverändert");
  await page.getByRole("button", { name: "Nächstes Dokument" }).click();

  /* von Hand gewählter Ordner hat Vorrang */
  await pdfToReview(page, textPdf(PDF_LINES.map(l => l.replace("05.02.2026", "09.02.2026"))));
  await page.getByRole("button", { name: "Anderer Ordner …" }).click();
  await page.getByRole("button", { name: /^03_Finanzen/ }).click();
  await page.getByRole("button", { name: /^Musterbank/ }).click();
  await page.getByRole("button", { name: "Absender ändern" }).click();
  await page.getByRole("searchbox", { name: "Absender" }).fill("Ganz Neu AG");
  await page.getByRole("button", { name: /^Neu:/ }).click();
  assert.match(await page.locator(".crumb").innerText(), /^03_Finanzen\s*›\s*Musterbank$/);
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("„Schon vorhanden?“ + „Abbrechen“: Dokument bleibt unverändert im Stapel", T, async () => {
  const drive = withTarget();
  const bytes = textPdf(PDF_LINES);
  const ex = drive.put("00_Dokumente_/03_Finanzen/Musterbank/alt.pdf", bytes);
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  await pdfToReview(page, bytes);
  /* vorhandene Datei ohne Prüfsumme, Download scheitert: nicht prüfbar */
  await context.route("https://graph.microsoft.com/**", async route => {
    if (route.request().method() === "GET" && route.request().url().endsWith("/items/" + ex.id)) { const m = drive.meta(ex); delete m.file.hashes; return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" }, body: JSON.stringify(m) }); }
    return route.fallback();
  });
  await context.route("https://public.test.1drv.com/**", r => r.fulfill({ status: 403, headers: { "Access-Control-Allow-Origin": "*" }, body: "" }));
  await page.evaluate(async () => { const s = await import("./js/store.js"); for (const it of Object.values(s.data.index.items)) it[3] = ""; });
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  const dlg = page.getByRole("dialog").filter({ hasText: "Schon vorhanden?" });
  await dlg.waitFor({ timeout: 60000 });
  await dlg.getByRole("button", { name: "Abbrechen" }).click();
  await page.getByRole("heading", { name: "Nicht abgelegt" }).waitFor();
  await page.getByText("Abgebrochen – nicht abgelegt. Das Dokument bleibt im Stapel.").waitFor();
  await page.getByRole("button", { name: "Später" }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).waitFor();
  const [d] = await idbDocs(page);
  assert.equal(d.status, "fail");
  assert.equal(puts(drive).length, 0);
  assert.deepEqual(state.errors, []);
  await context.close();
});

/* Foto um 90° gegen den Uhrzeigersinn gedreht */
async function sideways(page) {
  const b64 = (await letterImage(page, LETTER, { photo: true })).toString("base64");
  const data = await page.evaluate(async b64 => {
    const img = new Image(); img.src = "data:image/jpeg;base64," + b64; await img.decode();
    const c = document.createElement("canvas"); c.width = img.height; c.height = img.width;
    const x = c.getContext("2d"); x.translate(0, c.height); x.rotate(-Math.PI / 2); x.drawImage(img, 0, 0);
    return c.toDataURL("image/jpeg", 0.92);
  }, b64);
  return Buffer.from(data.split(",")[1], "base64");
}

test("Drehen: im Zuschnitt (Ränder neu erkannt, Text danach lesbar) und je Seite in der Dokumentansicht", T, async () => {
  const drive = withTarget();
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  await page.locator("input[data-cam]").first().setInputFiles(jpg("quer.jpg", await sideways(page)));
  const wrap = page.locator(".cropwrap");
  await wrap.waitFor();
  const ratio = async () => (await wrap.boundingBox()).width / (await wrap.boundingBox()).height;
  assert.ok(await ratio() > 1, "quer");
  await page.getByRole("button", { name: /Drehen/ }).click();
  await page.waitForFunction(() => { const b = document.querySelector(".cropwrap")?.getBoundingClientRect(); return b && b.height > b.width; });
  assert.equal(await page.locator(".crophint").innerText(), "Dokument erkannt", "Ränder nach dem Drehen neu erkannt");
  await shot(page, "21-zuschnitt-drehen");
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).waitFor({ timeout: 90000 });
  assert.equal(await page.locator("#fname").innerText(), "2026-03-12_Musterwerke_Rechnung.pdf", "Text nach dem Drehen erkannt");

  /* je Seite drehen: Seite wird quer, Ergebnis wird gespeichert und so abgelegt */
  await page.getByRole("button", { name: "Stapel" }).click();
  await page.locator(".list .item").first().click();
  await page.getByRole("button", { name: "Seite 1 drehen" }).click();
  await page.waitForFunction(() => { const i = document.querySelector(".pgcell img"); return i && i.complete && i.naturalWidth > i.naturalHeight; });
  let [d] = await idbDocs(page);
  assert.ok(d.pages[0].w > d.pages[0].h, "gedreht gespeichert");
  assert.equal(d.res, null, "Vorschlag wird neu berechnet");
  await page.getByRole("button", { name: "Seite 1 groß zeigen" }).click();
  await page.getByRole("button", { name: "Seite 1 drehen" }).click();   // Großansicht: „Drehen“
  await page.waitForFunction(() => { const i = document.querySelector(".preview img"); return i && i.complete && i.naturalWidth < i.naturalHeight; });
  [d] = await idbDocs(page);
  assert.ok(d.pages[0].w < d.pages[0].h);
  assert.deepEqual(state.errors.filter(e => !/too small to scale|cannot be recognized/.test(e)), []);
  await context.close();
});

test("Seite entfernen: Antippen löscht nicht, Großansicht mit „Seite entfernen“, Rückgängig bleibt länger", T, async () => {
  const drive = withTarget();
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  const foto = jpg("1.jpg", await letterImage(page, LETTER, { photo: true }));
  await page.locator("input[data-cam]").first().setInputFiles(foto);
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.locator("label:has-text('Seite hinzufügen') input").setInputFiles(foto);
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.locator(".list .item").first().click();
  await page.getByRole("heading", { name: "Dokument 1 · 2 Seiten" }).waitFor();
  await page.locator(".pgcell .thumb").first().click();
  await page.getByRole("heading", { name: "Seite 1 von 2" }).waitFor();
  assert.equal((await idbDocs(page))[0].pages.length, 2, "Antippen löscht nichts");
  for (const b of ["Drehen", "Neu aufnehmen", "Seite entfernen"]) {
    const box = await page.getByRole("button", { name: b }).first().boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44, b + " groß genug");
  }
  await page.waitForTimeout(3200);   // Meldung oben abwarten
  await shot(page, "22-seite-gross");
  await page.getByRole("button", { name: "Seite entfernen" }).click();
  await page.getByRole("heading", { name: "Dokument 1 · 1 Seite" }).waitFor();
  await page.waitForTimeout(400);
  await shot(page, "23-seite-entfernt");
  await page.waitForTimeout(6000);
  await page.getByRole("button", { name: "Rückgängig" }).click();   // nach über 6 s noch da
  await page.getByRole("heading", { name: "Dokument 1 · 2 Seiten" }).waitFor();
  /* letzte Seite: nur nach Rückfrage, Abbrechen behält das Dokument */
  await page.locator(".pgcell .thumb").first().click();
  await page.getByRole("button", { name: "Seite entfernen" }).click();
  await page.locator(".pgcell .thumb").first().click();
  await page.getByRole("button", { name: "Seite entfernen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();
  await page.getByRole("heading", { name: "Seite 1 von 1" }).waitFor();
  assert.equal((await idbDocs(page)).length, 1);
  assert.deepEqual(state.errors, []);
  await context.close();
});
