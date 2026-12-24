import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, sampleDrive, open, shot, setupAndLogin, letterImage, textPdf, LETTER, PDF_LINES, CLIENT_ID, ROOT } from "./fake.mjs";
import { versions } from "../../tools/version.mjs";
import { readFileSync } from "node:fs";

let browser, web;
before(async () => { web = await serve(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); web?.server.close(); });
const start = opts => open({ browser, url: web.url, ...opts });
const jpg = (name, buffer) => ({ name, mimeType: "image/jpeg", buffer });
const pdf = (name, buffer) => ({ name, mimeType: "application/pdf", buffer });
const T = { timeout: 120000 };
const fileInput = page => page.locator('input[type=file][multiple]').first();
const puts = drive => drive.log.filter(l => l.method === "PUT" && l.path.includes(":/") && !l.path.includes(".json"));

test("sw.js trägt die aktuelle Version (sonst: npm run stamp)", () => {
  const sw = readFileSync(ROOT + "sw.js", "utf8"), v = versions();
  for (const [k, val] of Object.entries(v)) assert.ok(sw.includes(`const ${k} = "${val}";`), k);
});

test("iPhone: Einrichtung, Anmeldung, Foto, Texterkennung, Regelvorschlag, Ablegen, Lernen", T, async () => {
  const drive = sampleDrive();
  const { context, page, state } = await start({ drive });
  await page.getByRole("heading", { name: "Einrichtung" }).waitFor();
  await shot(page, "01-einrichtung");
  await setupAndLogin(page);
  assert.equal(state.authorize.client_id, CLIENT_ID);
  assert.equal(state.authorize.redirect_uri, web.url);
  assert.equal(state.authorize.code_challenge_method, "S256");
  for (const s of ["Files.ReadWrite", "offline_access", "User.Read"]) assert.ok(state.authorize.scope.includes(s), s);
  assert.equal(await page.getByRole("button", { name: /Eingang sortieren/ }).count(), 0, "leerer Eingang: kein Knopf");
  await shot(page, "02-start");

  await page.locator("input[data-cam]").first().setInputFiles(jpg("foto.jpg", await letterImage(page, LETTER, { photo: true })));
  await page.getByRole("button", { name: "Übernehmen" }).waitFor();
  await shot(page, "03-zuschnitt");
  assert.match(await page.locator(".diag").innerText(), /Erkennung: sicher/);
  assert.equal(await page.locator(".crophint").innerText(), "Dokument erkannt");
  assert.equal(await page.locator(".cropwrap").getAttribute("data-st"), "ok");
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).waitFor({ timeout: 90000 });
  await shot(page, "04-pruefen");
  await page.screenshot({ path: (process.env.SHOTS_DIR || ROOT + "tests/shots") + "/04b-pruefen-ganz.png", fullPage: true });
  assert.equal(await page.locator("#fname").innerText(), "2026-03-12_Musterwerke_Rechnung.pdf");
  assert.match(await page.locator(".crumb").innerText(), /06_Wohnen[\s\S]*Musterwerke[\s\S]*NEU/);
  assert.match(await page.locator("#app").innerText(), /Beim Ablegen merken/i);
  await page.getByRole("checkbox", { name: /Web-Adresse/ }).uncheck();

  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  await page.getByRole("button", { name: "Anlegen & ablegen" }).click();
  await page.getByRole("heading", { name: "Abgelegt" }).waitFor({ timeout: 30000 });
  await shot(page, "05-abgelegt");

  const folder = drive.byPath("00_Dokumente_/06_Wohnen/Musterwerke");
  assert.ok(folder, "Ordner angelegt");
  assert.deepEqual(puts(drive).map(p => p.path), [`items/${folder.id}:/2026-03-12_Musterwerke_Rechnung.pdf:/content`]);
  assert.equal(puts(drive)[0].auth, "Bearer testtoken");
  const file = drive.byPath("00_Dokumente_/06_Wohnen/Musterwerke/2026-03-12_Musterwerke_Rechnung.pdf");
  assert.equal(file.content.subarray(0, 8).toString(), "%PDF-1.4");

  await assert.doesNotReject(async () => {
    for (let i = 0; i < 50 && !(drive.json("Apps/Dokumentenablage/regeln.json").absender[0].gelernt && drive.json("Apps/Dokumentenablage/index.json")?.items[file.id]); i++) await page.waitForTimeout(200);
  });
  const rule = drive.json("Apps/Dokumentenablage/regeln.json").absender[0];
  assert.equal(rule.gelernt, 1);
  assert.ok(rule.erkennung.eines.includes("4711-0815"), "Kundennummer gemerkt");
  assert.ok(!rule.erkennung.eines.includes("musterwerke.example"), "abgewähltes Merkmal nicht gemerkt");
  assert.ok(drive.json("Apps/Dokumentenablage/index.json").items[file.id], "Index enthält die Datei");
  assert.equal(state.ai.length, 0, "ohne Schlüssel keine KI");

  await page.getByRole("button", { name: "Nächstes Dokument" }).click();
  await page.getByText("Zuletzt abgelegt").waitFor();
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await shot(page, "06-einstellungen");
  await page.getByRole("button", { name: /Regeln ansehen/ }).click();
  await page.getByRole("button", { name: /Musterwerke/ }).click();
  await shot(page, "07-regel");
  await page.getByLabel("Darf nicht vorkommen").fill("Werbung");
  await page.getByRole("button", { name: "Speichern" }).click();
  for (let i = 0; i < 50 && !drive.json("Apps/Dokumentenablage/regeln.json").absender[0].erkennung.nicht.length; i++) await page.waitForTimeout(200);
  assert.deepEqual(drive.json("Apps/Dokumentenablage/regeln.json").absender[0].erkennung.nicht, ["Werbung"]);
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Desktop: Anmeldung per Popup; Duplikat wird erkannt; Ordnerliste wird geblättert", T, async () => {
  const drive = sampleDrive();
  const bytes = textPdf(PDF_LINES);
  drive.put("00_Dokumente_/03_Finanzen/Musterbank/schon-da.pdf", bytes);
  const { context, page, state } = await start({ drive, mobile: false });
  await setupAndLogin(page);
  assert.equal(page.url(), web.url, "Popup: das Hauptfenster bleibt");
  await fileInput(page).setInputFiles(pdf("rechnung.pdf", bytes));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).waitFor({ timeout: 60000 });
  assert.equal(await page.locator("#fname").innerText(), "2026-02-05_Musterwerke_Rechnung.pdf", "Text aus der PDF-Textebene");
  await shot(page, "08-desktop-pruefen");
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  await page.getByRole("button", { name: "Anlegen & ablegen" }).click();
  await page.getByText("Schon vorhanden in „03_Finanzen/Musterbank“ – übersprungen").waitFor({ timeout: 30000 });
  await shot(page, "09-duplikat");
  assert.equal(puts(drive).length, 0);
  assert.equal(drive.byPath("00_Dokumente_/06_Wohnen/Musterwerke"), null, "kein Ordner für ein Duplikat");
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("KI mit 401: stiller Rückfall auf die Regeln; vorübergehender Fehler beim Upload wird wiederholt; Namenskonflikt ergibt (2)", T, async () => {
  const drive = sampleDrive();
  drive.put("00_Dokumente_/06_Wohnen/Musterwerke/2026-02-05_Musterwerke_Rechnung.pdf", "anderer Inhalt");
  drive.failures.push({ method: "PUT", match: /Rechnung\.pdf:\/content$/, status: 503 });
  const { context, page, state } = await start({ drive, storage: { aiOn: true, apiKey: "sk-ant-test" }, anthropic: () => ({ status: 401, body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } }) });
  await setupAndLogin(page);
  await fileInput(page).setInputFiles(pdf("r.pdf", textPdf(PDF_LINES)));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByText("KI nicht verfügbar – Regeln verwendet").waitFor({ timeout: 60000 });
  await shot(page, "10-ki-nicht-verfuegbar");
  assert.equal(state.ai.length, 1);
  assert.equal(await page.locator("#fname").innerText(), "2026-02-05_Musterwerke_Rechnung.pdf");
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  /* gleicher Name, anderer Inhalt: Hinweiskarte (nicht vergleichbar, Datum, Ordner und Art gleich), dann als (2) */
  await page.getByText("(Ähnlichkeit mittel)").waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "Trotzdem ablegen" }).click();
  await page.getByRole("heading", { name: "Abgelegt" }).waitFor({ timeout: 60000 });
  await page.getByText(/Trotzdem abgelegt als .*\(2\)/).waitFor();
  assert.ok(drive.byPath("00_Dokumente_/06_Wohnen/Musterwerke/2026-02-05_Musterwerke_Rechnung (2).pdf"));
  assert.equal(puts(drive).filter(p => p.path.endsWith("Rechnung.pdf:/content")).length, 2, "503, dann Wiederholung mit 409");
  assert.deepEqual(state.errors.filter(e => !/KI/.test(e)), []);
  await context.close();
});

test("KI: richtige Anfrage, Sonnet nur bei Widerspruch, Vorschlag wird übernommen, Kosten", T, async () => {
  const drive = sampleDrive();
  const answer = model => ({ status: 200, body: { id: "msg", type: "message", role: "assistant", model, stop_reason: "end_turn", usage: { input_tokens: 2000, output_tokens: 200 }, content: [{ type: "text", text: JSON.stringify({ absender: "Musterbank", dokumentart: "Information", datum: "2026-02-04", ordner: "03_Finanzen/Musterbank", neuerOrdner: false, konfidenz: "hoch", begruendung: "Testantwort." }) }] } });
  const { context, page, state } = await start({ drive, storage: { aiOn: true, apiKey: "sk-ant-test" }, anthropic: req => answer(req.body.model) });
  await setupAndLogin(page);
  await fileInput(page).setInputFiles(pdf("r.pdf", textPdf(PDF_LINES)));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByText("Vorschlag der KI. Testantwort.").waitFor({ timeout: 60000 });
  assert.deepEqual(state.ai.map(a => a.body.model), ["claude-haiku-5-5", "claude-sonnet-5-6"]);
  const [first, second] = state.ai;
  assert.equal(first.headers["x-api-key"] || first.headers.authorization?.replace("Bearer ", ""), "sk-ant-test");
  assert.equal(first.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(first.body.output_config.format.type, "json_schema");
  assert.equal(second.body.output_config.effort, "low");
  for (const k of ["temperature", "top_p", "thinking"]) assert.equal(first.body[k], undefined, k);
  assert.equal(first.body.messages.length, 1);
  assert.equal(first.body.messages[0].content[0].type, "document");
  assert.equal(await page.locator("#fname").innerText(), "2026-02-04_Musterbank_Information.pdf");
  await page.getByRole("button", { name: "Stapel" }).click();
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByText(/Geschätzte Kosten diesen Monat: 0,0063 \$/).waitFor();
  await page.getByRole("switch", { name: /KI verwenden/ }).click();
  assert.equal(await page.getByLabel("API-Schlüssel").count(), 0);
  assert.equal(await page.getByText(/Kosten/).count(), 0);
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Eingang sortieren: verschieben und umbenennen, Doppelte in den Papierkorb", T, async () => {
  const drive = sampleDrive();
  const known = textPdf([...PDF_LINES, "Zusatz"]);
  drive.put("00_Dokumente_/06_Wohnen/Miete/vorhanden.pdf", known);
  const neu = drive.put("00_Dokumente_/_Eingang/scan1.pdf", textPdf(PDF_LINES));
  const dup = drive.put("00_Dokumente_/_Eingang/scan2.pdf", known);
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  await page.getByRole("button", { name: /Eingang sortieren/ }).click();
  await page.getByRole("button", { name: "Alle ablegen (2)" }).waitFor({ timeout: 90000 });
  await shot(page, "11-vorschlaege");
  await page.getByRole("button", { name: "Alle ablegen (2)" }).click();
  await page.getByRole("button", { name: "Anlegen & ablegen" }).click();
  await page.getByText("Doppelt – aus Eingang in den Papierkorb gelegt").waitFor({ timeout: 60000 });
  await shot(page, "12-eingang-fertig");
  assert.equal(drive.pathOf(drive.items.get(neu.id)), "00_Dokumente_/06_Wohnen/Musterwerke/2026-02-05_Musterwerke_Rechnung.pdf");
  assert.equal(drive.items.has(dup.id), false);
  assert.ok(drive.byPath("00_Dokumente_/06_Wohnen/Miete/vorhanden.pdf"), "Original bleibt");
  assert.equal(puts(drive).length, 0, "nichts neu hochgeladen");
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Große PDF: Upload-Sitzung in Blöcken; gleichzeitige Regel-Änderung wird zusammengeführt", T, async () => {
  const drive = sampleDrive();
  const big = Buffer.concat([textPdf(PDF_LINES), Buffer.from("\n%" + "x".repeat(6 * 1024 * 1024) + "\n")]);
  const { context, page, state } = await start({ drive, mobile: false });
  await setupAndLogin(page);
  await fileInput(page).setInputFiles(pdf("gross.pdf", big));
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).waitFor({ timeout: 60000 });
  /* ein anderes Gerät ändert regeln.json: erstes Schreiben wird mit 412 abgelehnt */
  const remote = drive.byPath("Apps/Dokumentenablage/regeln.json"), other = drive.json("Apps/Dokumentenablage/regeln.json");
  other.absender.push({ id: "a-anderes-geraet", name: "Anderes Gerät", ordner: "01_Gesundheit/X", erkennung: { eines: ["zzz"] } });
  remote.content = Buffer.from(JSON.stringify(other)); remote.v++;
  drive.failures.push({ method: "PUT", match: new RegExp(`^items/${remote.id}/content$`), status: 412 });
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  await page.getByRole("button", { name: "Anlegen & ablegen" }).click();
  await page.getByRole("heading", { name: "Abgelegt" }).waitFor({ timeout: 60000 });
  const file = drive.byPath("00_Dokumente_/06_Wohnen/Musterwerke/2026-02-05_Musterwerke_Rechnung.pdf");
  assert.ok(file.content.equals(big), "Inhalt vollständig und unverändert");
  const [session] = Object.values(drive.sessions);
  assert.deepEqual(session.ranges.map(r => r[0]), [0, 5242880]);
  for (let i = 0; i < 50 && !drive.json("Apps/Dokumentenablage/regeln.json").absender[0]?.gelernt && !drive.json("Apps/Dokumentenablage/regeln.json").absender.some(a => a.gelernt); i++) await page.waitForTimeout(200);
  const rules = drive.json("Apps/Dokumentenablage/regeln.json").absender;
  assert.deepEqual(rules.map(r => r.name).sort(), ["Anderes Gerät", "Musterwerke"]);
  assert.equal(rules.find(r => r.name === "Musterwerke").gelernt, 1);
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Ohne Netz: App startet aus dem Speicher, Foto in den Stapel, Texterkennung läuft", T, async () => {
  const drive = sampleDrive();
  const { context, page, state } = await start({ drive, serviceWorkers: "allow", storage: { setupSeen: true } });
  await page.getByRole("heading", { name: "Dokument ablegen" }).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise(r => navigator.serviceWorker.controller ? r() : navigator.serviceWorker.addEventListener("controllerchange", r))));
  await context.setOffline(true);
  await page.reload();
  await page.getByText(/Ohne Netz/).waitFor();
  await page.locator("input[data-cam]").first().setInputFiles(jpg("foto.jpg", await letterImage(page, LETTER, { photo: true })));
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).waitFor();
  await shot(page, "13-offline-stapel");
  await page.reload();
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).waitFor({ timeout: 90000 });
  assert.match(await page.locator("#fname").innerText(), /^2026-03-12_Musterwerke.*_Rechnung\.pdf$/);
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  await page.getByText("Keine Internetverbindung. Die Dokumente bleiben im Stapel.").waitFor();
  assert.deepEqual(state.errors, []);
  await context.close();
});

/* ---------- Inhaltliche Duplikate: neues Foto eines schon abgelegten Scans ---------- */
const ALT = "00_Dokumente_/06_Wohnen/Musterwerke/2026-03-12_Musterwerke-Energie_Rechnung.pdf";
const NEU = "00_Dokumente_/06_Wohnen/Musterwerke/2026-03-12_Musterwerke_Rechnung.pdf";
/* Scan ohne Textebene, wie ihn die App selbst erzeugt */
async function scanPdf(page) {
  const jpeg = (await letterImage(page, LETTER)).toString("base64");
  return Buffer.from(await page.evaluate(async b64 => {
    const { buildPdf } = await import("./js/pdfutil.js");
    const pdf = await buildPdf([{ blob: await (await fetch("data:image/jpeg;base64," + b64)).blob() }]);
    return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(",")[1]); f.readAsDataURL(pdf); });
  }, jpeg), "base64");
}
async function newPhoto(oldPath) {
  const drive = sampleDrive();
  const app = await start({ drive }), { page } = app;
  await setupAndLogin(page);
  const old = drive.put(oldPath, await scanPdf(page));
  await page.locator("input[data-cam]").first().setInputFiles(jpg("foto.jpg", await letterImage(page, LETTER, { photo: true })));
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click({ timeout: 90000 });
  const create = page.getByRole("button", { name: "Anlegen & ablegen" }), card = page.getByText("Liegt vermutlich schon ab:");
  await create.or(card).first().waitFor({ timeout: 60000 });
  if (await create.isVisible()) await create.click();
  await card.waitFor({ timeout: 60000 });
  return { ...app, drive, old };
}

test("Duplikat nach Inhalt: Karte, „Nicht ablegen“ legt nichts ab", T, async () => {
  const { context, page, state, drive, old } = await newPhoto(ALT);
  const dialog = page.getByRole("dialog");
  assert.match(await dialog.innerText(), /06_Wohnen\/Musterwerke\/2026-03-12_Musterwerke-Energie_Rechnung\.pdf \(Ähnlichkeit hoch\)/);
  assert.equal(await dialog.getByRole("link", { name: "In OneDrive öffnen" }).getAttribute("href"), "https://onedrive.live.com/x/" + old.id);
  await dialog.getByRole("img", { name: /Vorschau/ }).waitFor();
  await shot(page, "14-inhaltsduplikat");
  await dialog.getByRole("button", { name: "Nicht ablegen" }).click();
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await page.getByRole("heading", { name: "Nicht abgelegt" }).waitFor();
  assert.equal(puts(drive).length, 0);
  assert.ok(drive.items.has(old.id));
  await page.getByRole("button", { name: "Nächstes Dokument" }).click();
  await page.getByRole("heading", { name: "Dokument ablegen" }).waitFor();
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Duplikat nach Inhalt: anderer Ordner und anderer Absendername, „Trotzdem ablegen“ legt ab", T, async () => {
  const { context, page, state, drive, old } = await newPhoto("00_Dokumente_/07_Fahrzeuge/Wagen/Leasing Rechnung/2026-03-12_Ganz-Anders_Rechnung.pdf");
  assert.match(await page.getByRole("dialog").innerText(), /Leasing Rechnung[\s\S]*Ähnlichkeit hoch/);
  await page.getByRole("button", { name: "Trotzdem ablegen" }).click();
  await page.getByRole("heading", { name: "Abgelegt" }).waitFor({ timeout: 30000 });
  assert.ok(drive.byPath(NEU));
  assert.ok(drive.items.has(old.id));
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Duplikat nach Inhalt: „Vorhandene ersetzen“ fragt nach, löscht die alte und legt die neue ab", T, async () => {
  const { context, page, state, drive, old } = await newPhoto(NEU);   // gleicher Name: das neue bekommt ihn danach
  await page.getByRole("button", { name: "Vorhandene ersetzen" }).click();
  assert.ok(drive.items.has(old.id), "erst nach Rückfrage");
  await page.getByRole("button", { name: "Ersetzen", exact: true }).click();
  await page.getByRole("heading", { name: "Abgelegt" }).waitFor({ timeout: 30000 });
  await page.getByText(/Vorhandene ersetzt/).waitFor();
  assert.equal(drive.items.has(old.id), false);
  assert.deepEqual(drive.files("00_Dokumente_/06_Wohnen/Musterwerke/"), [NEU]);
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Eingang: inhaltliches Duplikat wird übersprungen, markiert und nicht gelöscht", T, async () => {
  const drive = sampleDrive();
  const old = drive.put("00_Dokumente_/06_Wohnen/Miete/2026-02-05_Musterwerke_Rechnung.pdf", textPdf([...PDF_LINES, "Zusatz"]));
  const inbox = drive.put("00_Dokumente_/_Eingang/scan1.pdf", textPdf(PDF_LINES));
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  await page.getByRole("button", { name: /Eingang sortieren/ }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).click({ timeout: 90000 });
  await page.getByRole("button", { name: "Anlegen & ablegen" }).click();
  await page.getByText("(Ähnlichkeit hoch)").waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "Nicht ablegen" }).click();
  await page.getByText("Die Datei bleibt im Eingang.").waitFor();
  assert.equal(drive.pathOf(drive.items.get(inbox.id)), "00_Dokumente_/_Eingang/scan1.pdf");
  assert.ok(drive.items.has(old.id));
  assert.equal(drive.byPath("00_Dokumente_/06_Wohnen/Musterwerke"), null, "kein Ordner angelegt");
  assert.equal(drive.log.filter(l => l.method === "DELETE" || l.method === "PATCH").length, 0);
  await page.getByRole("button", { name: "Nächstes Dokument" }).click();
  await page.getByText("1 davon vermutlich schon abgelegt").waitFor();
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Kontosperre: fremdes Konto wird abgewiesen, eigenes Konto darf", T, async () => {
  const { createHash } = await import("node:crypto");
  const hash = id => createHash("sha256").update("dokumentenablage:" + id).digest("hex");
  // fremdes Konto
  const fremd = sampleDrive(); fremd.meId = "fremdeskonto99";
  const a = await start({ drive: fremd, allowedAccounts: [hash("eigeneskonto01")] });
  await a.page.getByLabel("Client-ID", { exact: true }).fill(CLIENT_ID);
  await a.page.getByRole("button", { name: "Speichern" }).click();
  await a.page.getByRole("button", { name: "Bei Microsoft anmelden" }).click();
  await a.page.getByText("Kein Zugriff: Diese App ist nur für ihren Besitzer freigegeben.").first().waitFor({ timeout: 30000 });
  assert.equal(fremd.log.length, 0, "kein Zugriff auf Dateien");
  await a.context.close();
  // eigenes Konto
  const eigen = sampleDrive(); eigen.meId = "eigeneskonto01";
  const b = await start({ drive: eigen, allowedAccounts: [hash("eigeneskonto01")] });
  await setupAndLogin(b.page);
  assert.equal(await b.page.getByText("Kein Zugriff").count(), 0);
  await b.context.close();
});

test("Neu aufnehmen: im Zuschnitt und für eine einzelne Seite", T, async () => {
  const drive = sampleDrive();
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  const img1 = await letterImage(page, LETTER, { photo: true });
  const img2 = await letterImage(page, LETTER, { photo: false });
  await page.locator("input[data-cam]").first().setInputFiles(jpg("a.jpg", img1));
  await page.getByRole("button", { name: "Übernehmen" }).waitFor();
  const src1 = await page.locator(".cropwrap img").first().getAttribute("src");
  // Foto gefällt nicht: neu aufnehmen
  await page.locator("input[data-retake]").setInputFiles(jpg("b.jpg", img2));
  await page.waitForFunction(old => { const i = document.querySelector(".cropwrap img"); return i && i.getAttribute("src") !== old; }, src1);
  await page.getByRole("button", { name: "Übernehmen" }).click();
  // Seite 1 im Dokument ersetzen
  await page.locator(".list .item").first().click();
  await page.getByRole("heading", { name: "Dokument 1" }).waitFor();
  assert.equal(await page.locator(".pgcell").count(), 1);
  const before = await page.locator(".pgcell img").first().getAttribute("src");
  await page.locator("input[data-repage='0']").setInputFiles(jpg("c.jpg", img1));
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await page.getByRole("heading", { name: "Dokument 1" }).waitFor();
  assert.equal(await page.locator(".pgcell").count(), 1, "Seite ersetzt, nicht angehängt");
  assert.notEqual(await page.locator(".pgcell img").first().getAttribute("src"), before);
  assert.deepEqual(state.errors, []);
  await context.close();
});

test("Zwei Seiten: Stapelbild, Meldungen, Zuschnittziel, Seitenleiste in der Prüfansicht, PDF mit zwei Seiten", T, async () => {
  const drive = sampleDrive();
  const { context, page, state } = await start({ drive });
  await setupAndLogin(page);
  const seite1 = jpg("1.jpg", await letterImage(page, LETTER, { photo: true }));
  const seite2 = jpg("2.jpg", await letterImage(page, [["Seite 2 der Rechnung", 90, 200, 60], ["Einzelaufstellung Verbrauch", 90, 320]], { photo: true }));
  const uebernehmen = page.getByRole("button", { name: "Übernehmen" });
  const note = text => page.getByRole("status").filter({ hasText: text }).waitFor();
  const dest = () => page.locator(".cropdest").innerText();

  await page.locator("input[data-cam]").first().setInputFiles(seite1);
  await uebernehmen.waitFor();
  assert.equal(await dest(), "Neues Dokument");
  await uebernehmen.click();
  await note("Dokument 1 angelegt");
  assert.equal(await page.locator(".dstack").count(), 0, "eine Seite: kein Stapelbild");

  await page.locator("label:has-text('Seite hinzufügen') input").setInputFiles(seite2);
  await uebernehmen.waitFor();
  assert.equal(await dest(), "Seite 2 von Dokument 1");
  await shot(page, "15-zuschnitt-seite2");
  await uebernehmen.click();
  await note("Seite 2 zu Dokument 1 hinzugefügt");
  assert.equal(await page.locator(".dstack").count(), 1);
  assert.equal(await page.locator(".dstack .leaf").count(), 1, "ein Blatt dahinter");
  assert.equal(await page.locator(".dstack .pcount").innerText(), "2");
  assert.equal(await page.locator(".list b.pages").innerText(), "2 Seiten");

  await page.locator("label:has-text('Neues Dokument') input").setInputFiles(seite1);
  await uebernehmen.waitFor();
  assert.equal(await dest(), "Neues Dokument");
  await uebernehmen.click();
  await note("Dokument 2 angelegt");
  await shot(page, "16-stapel-zwei-seiten");
  await page.locator(".list .item").nth(1).click();
  await page.getByRole("heading", { name: "Dokument 2 · 1 Seite" }).waitFor();
  await page.getByRole("button", { name: "Dokument löschen" }).click();
  await page.getByRole("button", { name: "Löschen", exact: true }).click();

  await page.locator(".list .item").first().click();
  await page.getByRole("heading", { name: "Dokument 1 · 2 Seiten" }).waitFor();
  await page.locator("input[data-repage='0']").setInputFiles(seite1);
  await uebernehmen.waitFor();
  assert.equal(await dest(), "Ersetzt Seite 1 von Dokument 1");
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await page.getByRole("button", { name: "Stapel" }).click();

  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "In OneDrive ablegen" }).waitFor({ timeout: 90000 });
  await page.getByText("Dokument mit 2 Seiten – wird als eine PDF abgelegt").waitFor();
  const minis = page.locator(".pstrip .pmini"), big = page.locator(".preview img");
  assert.equal(await minis.count(), 2);
  const srcs = await minis.locator("img").evaluateAll(l => l.map(i => i.src));
  assert.equal(await big.getAttribute("src"), srcs[0]);
  await minis.nth(1).click();
  assert.equal(await big.getAttribute("src"), srcs[1]);
  assert.equal(await big.getAttribute("alt"), "Seite 2");
  assert.equal(await minis.nth(1).getAttribute("aria-current"), "true");
  assert.equal(await minis.nth(0).getAttribute("aria-current"), null);
  await shot(page, "17-pruefen-zwei-seiten");
  await minis.nth(0).click();
  assert.equal(await big.getAttribute("src"), srcs[0]);

  await page.getByRole("button", { name: "In OneDrive ablegen" }).click();
  await page.getByRole("button", { name: "Anlegen & ablegen" }).click();
  await page.getByRole("heading", { name: "Abgelegt" }).waitFor({ timeout: 30000 });
  const [file, ...rest] = drive.files("00_Dokumente_/06_Wohnen/Musterwerke/");
  assert.equal(rest.length, 0, "genau eine Datei");
  assert.match(drive.byPath(file).content.toString("latin1"), /\/Type \/Pages [^>]*\/Count 2 >>/);
  /* Tesseract meldet winzige Bildreste als console.error */
  assert.deepEqual(state.errors.filter(e => !/too small to scale|cannot be recognized/.test(e)), []);
  await context.close();
});
