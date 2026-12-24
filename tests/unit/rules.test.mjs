/* Nur erfundene Musterdaten. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, detectDate, detectArt, scoreSenders, confidence, learn, suggestFeatures, findIbans, findFirm, findNumbers, findDomains, emptyRegeln, mergeRegeln, normalizeRegeln, fold, hasWord, confuse, senderFolder } from "../../js/rules.js";
import { buildName, cleanName, namePart, safeName, numbered, metaMatch, shortFirm } from "../../js/names.js";

const NOW = "2026-06-30";
const IBAN = "DE00 1111 2222 3333 4444 55";
const regeln = normalizeRegeln({
  version: 1,
  absender: [
    { id: "musterbank", name: "Musterbank", ordner: "03_Finanzen/Musterbank", erkennung: { alle: [], eines: ["MUSTDE00XXX", "Musterbank eG"], iban: [IBAN], nicht: [] }, dokumentarten: { "Kontoauszug": ["Kontoauszug"] }, standardArt: "Schreiben", gelernt: 0 },
    { id: "beispiel-versicherung", name: "Beispiel Versicherung", ordner: "02_Versicherungen/Beispiel", erkennung: { alle: ["Police"], eines: ["beispiel-versicherung.example"], iban: [], nicht: ["Werbung"] } }
  ],
  dokumentarten: { "Rechnung": ["Rechnung", "Rechnungsnummer"] },
  ordnerHinweise: [{ stichworte: ["Arzt", "Praxis"], ordner: "01_Gesundheit/Arzt" }]
});

const AUSZUG = `Musterbank eG · Musterweg 1 · 00000 Musterstadt
Herrn Max Beispiel                                   Datum: 05.04.2026
Kontoauszug Nr. 3 vom 31.03.2026
IBAN DE00 1111 2222 3333 4444 55   BIC MUSTDE00XXX
alter Kontostand 100,00
Buchung 12.03.2026 Miete`;

test("Text vereinheitlichen: Umlaute, ß, Verwechslungen", () => {
  assert.equal(fold("Straße MÜLLER"), fold("Strasse Mueller"));
  assert.equal(confuse(fold("B1C 0ffice")), confuse(fold("BlC Office")));
  assert.ok(hasWord(confuse(fold("Musterbank eG")), "Muster bank"), "fehlendes Leerzeichen wird toleriert");
  assert.ok(!hasWord(confuse(fold("Abrechnung")), "Rechnung"), "nur ab Wortanfang");
  assert.ok(!hasWord(confuse(fold("Agentur")), "AG"), "kurze Wörter nur ganz");
});

test("Datum: Formate", () => {
  const d = t => detectDate(t, null, { now: NOW }).datum;
  assert.equal(d("Datum: 12.03.2026"), "2026-03-12");
  assert.equal(d("Datum: 1.3.26"), "2026-03-01");
  assert.equal(d("Musterstadt, den 12. März 2026"), "2026-03-12");
  assert.equal(d("Datum 3 Maerz 2026"), "2026-03-03");
  assert.equal(d("Erstellt 2026-02-28"), "2026-02-28");
  assert.equal(d("Datum: 1O.O3.2O26"), "2026-03-10");
});
test("Datum: Reihenfolge der Hinweise", () => {
  const r = t => detectDate(t, null, { now: NOW, captured: "2026-06-29" });
  assert.deepEqual(r(AUSZUG), { datum: "2026-04-05", quelle: "Datum-Feld" });
  assert.equal(r("x\nx\nx\nx\nx\nx\nx\nBescheid vom 02.02.2026\nZahlung am 09.05.2026").datum, "2026-02-02");
  assert.equal(r("Firma\n14.01.2026\nText\nText\nText\nText\nText\nText\nText\nText\nText\nbis 20.06.2026").datum, "2026-01-14");
  assert.equal(r("a\na\na\na\na\na\na\na\na\na\nam 03.01.2026 und 07.02.2026").datum, "2026-02-07");
});
test("Datum: Zukunft, Geburtsdatum, Fälligkeit und Fallback", () => {
  const r = t => detectDate(t, null, { now: NOW, captured: "2026-06-29" });
  assert.deepEqual(r("kein Datum"), { datum: "2026-06-29", quelle: "Aufnahme" });
  assert.equal(r("Datum: 01.12.2027").quelle, "Aufnahme");
  assert.equal(r("Geburtsdatum: 01.01.1990\nfällig am 01.05.2026").quelle, "Aufnahme");
  assert.equal(r("Datum: 31.02.2026").quelle, "Aufnahme");
});
test("Datum: rechts oben im Briefkopf hat Vorrang", () => {
  const lines = [{ t: "Seit 01.01.1995 für Sie da", x: 0.1, y: 0.05 }, { t: "Stichtag 04.04.2026", x: 0.1, y: 0.1 }, { t: "07.05.2026", x: 0.7, y: 0.12 }];
  assert.equal(detectDate("", lines, { now: NOW }).datum, "2026-05-07");
});

test("IBAN finden, auch mit Lesefehlern", () => {
  assert.deepEqual(findIbans("IBAN: DE00 1111 2222 3333 4444 55 BIC X").map(x => x.iban), ["DE00111122223333444455"]);
  assert.deepEqual(findIbans("DEOO1111222233334444SS").map(x => x.iban), []);
  assert.deepEqual(findIbans("DEOO l111 2222 3333 4444 55").map(x => x.iban), ["DE00111122223333444455"]);
});

test("Absender erkennen mit Konfidenz", () => {
  const l = scoreSenders(regeln, AUSZUG);
  assert.equal(l[0].rule.id, "musterbank");
  assert.equal(confidence(l), "hoch");
  assert.equal(confidence(scoreSenders(regeln, "Gruß von der Musterbank eG")), "mittel");
  assert.equal(scoreSenders(regeln, "völlig anderer Text").length, 0);
});
test("Absender: IBAN mit Leerzeichen und 0/O", () => {
  const l = scoreSenders(regeln, "Konto DEOO11112222 33334444 55");
  assert.equal(l[0].rule.id, "musterbank");
  assert.ok(l[0].ibanHit);
});
test("Absender: alle und nicht", () => {
  const text = "beispiel-versicherung.example Ihre Police";
  assert.equal(scoreSenders(regeln, text)[0].rule.id, "beispiel-versicherung");
  assert.equal(scoreSenders(regeln, text + " Werbung").length, 0);
  assert.equal(scoreSenders(regeln, "beispiel-versicherung.example").length, 0);
});

test("Gesamtergebnis: Kontoauszug", () => {
  const r = classify(regeln, AUSZUG, { now: NOW });
  assert.equal(r.absender, "Musterbank");
  assert.equal(r.ordner, "03_Finanzen/Musterbank");
  assert.equal(r.art, "Kontoauszug");
  assert.equal(r.datum, "2026-04-05");
  assert.equal(r.conf, "hoch");
  assert.equal(buildName(r), "2026-04-05_Musterbank_Kontoauszug.pdf");
});
test("Ohne Regel: Ordnerhinweis, Firmenname, vorhandener Ordnername", () => {
  const r = classify(regeln, "Praxis Dr. Beispiel\nRechnung Nr. 4\nDatum: 02.06.2026", { now: NOW });
  assert.equal(r.ordner, "01_Gesundheit/Arzt");
  assert.equal(r.absender, "Praxis Dr. Beispiel");
  assert.equal(r.art, "Rechnung");
  assert.equal(r.conf, "niedrig");
  const o = classify(emptyRegeln(), "Stadtwerke Nirgendwo\nAbschlag", { now: NOW, paths: ["06_Wohnen", "06_Wohnen/Stadtwerke Nirgendwo"] });
  assert.equal(o.ordner, "06_Wohnen/Stadtwerke Nirgendwo");
  assert.equal(o.conf, "mittel");
  const x = classify(emptyRegeln(), "nichts", { now: NOW });
  assert.equal(x.ordner, "");
  assert.equal(x.art, "Dokument");
});
test("Dokumentart: absenderspezifisch vor allgemein, sonst standardArt", () => {
  const rule = { dokumentarten: { "Depotauszug": ["Depotübersicht"] }, standardArt: "Mitteilung" };
  assert.equal(detectArt(regeln, rule, "Depotuebersicht zur Rechnung"), "Depotauszug");
  assert.equal(detectArt(regeln, rule, "Ihre Rechnung"), "Rechnung");
  assert.equal(detectArt(regeln, rule, "Hallo"), "Mitteilung");
});

test("Namensbildung", () => {
  assert.equal(buildName({ datum: "2026-01-02", absender: "Muster & Söhne GmbH_Nord", art: "Beitrags rechnung" }), "2026-01-02_Muster-und-Söhne-GmbH-Nord_Beitrags-rechnung.pdf");
  assert.equal(buildName({ datum: "2026-01-02", absender: "a/b:c*?\"<>|", art: "", ext: ".jpg" }), "2026-01-02_a-bc_Dokument.jpg");
  assert.equal(namePart("  e.V.  "), "e-V");
  assert.equal(cleanName("Mein Brief?.pdf", "2026-01-01"), "Mein-Brief.pdf");
  assert.equal(cleanName("", "2026-01-01"), "2026-01-01_Dokument.pdf");
  assert.equal(safeName("CON.pdf"), "Dokument.pdf");
  assert.equal(numbered("a.pdf", 3), "a (3).pdf");
  assert.equal(shortFirm("Muster Versicherung AG"), "Muster Versicherung");
  assert.equal(shortFirm("Musterag"), "Musterag");
  assert.ok(metaMatch("2026-01-02_Muster_Rechnung.pdf", { datum: "2026-01-02", absender: "Muster", art: "Rechnung" }));
});

const BRIEF = `Beispielwerke Energie GmbH · Am Hang 1 · 00000 Musterstadt
info@beispielwerke.example   www.beispielwerke.example
Kundennummer: 4711-0815
Rechnungsnummer: 99999999
Rechnung vom 03.05.2026
Bankverbindung DE00 5555 6666 7777 8888 99
Der Betrag wird von Ihrem Konto DE00 1234 0000 0000 0000 01 abgebucht.`;

test("Merkmale vorschlagen (ohne eigene IBAN und Rechnungsnummer)", () => {
  assert.equal(findFirm(BRIEF), "Beispielwerke Energie GmbH");
  assert.deepEqual(findDomains(BRIEF + " x@gmail.com"), ["beispielwerke.example"]);
  assert.deepEqual(findNumbers(BRIEF), ["4711-0815"]);
  const f = suggestFeatures(emptyRegeln(), BRIEF, "Beispielwerke");
  assert.deepEqual(f.map(x => x.typ).sort(), ["domain", "firma", "iban", "name", "nummer"]);
  assert.equal(f.find(x => x.typ === "iban").wert, "DE00555566667777888899");
});
test("Lernen: neue Regel, danach wird der Absender erkannt", () => {
  const before = emptyRegeln();
  const merkmale = suggestFeatures(before, BRIEF, "Beispielwerke");
  const { regeln: after, gemerkt } = learn(before, { absender: "Beispielwerke", ordner: "06_Wohnen/Beispielwerke", art: "Rechnung", text: BRIEF, merkmale, now: 1000 });
  assert.equal(before.absender.length, 0, "Eingabe bleibt unverändert");
  assert.equal(after.absender.length, 1);
  assert.ok(gemerkt.some(g => g.startsWith("IBAN DE00")));
  const r = classify(after, "Beispielwerke Energie GmbH\nKundennummer 4711-0815\nRechnung\nDatum: 01.06.2026", { now: NOW });
  assert.equal(r.ordner, "06_Wohnen/Beispielwerke");
  assert.equal(r.conf, "hoch");
  assert.equal(r.art, "Rechnung");
  assert.deepEqual(suggestFeatures(after, BRIEF, "Beispielwerke"), [], "nichts doppelt merken");
});
test("Lernen: Ordner ändern, Eingang und leerer Absender lernen nichts", () => {
  const a = learn(regeln, { absender: "musterbank", ordner: "03_Finanzen/Konto", art: "Kontoauszug", now: 5 });
  assert.equal(a.regeln.absender.length, 2);
  assert.equal(a.regeln.absender.find(r => r.id === "musterbank").ordner, "03_Finanzen/Konto");
  assert.equal(a.regeln.absender.find(r => r.id === "musterbank").gelernt, 1);
  assert.equal(learn(regeln, { absender: "X", ordner: "_Eingang" }).regeln.absender.length, 2);
  assert.equal(learn(regeln, { absender: " ", ordner: "a/b" }).gemerkt.length, 0);
});
test("Gemeinsame IBAN zählt weniger", () => {
  let r = learn(emptyRegeln(), { absender: "Alpha", ordner: "a", merkmale: [{ typ: "iban", wert: "DE00999900000000000000" }], now: 1 }).regeln;
  r = learn(r, { absender: "Beta", ordner: "b", merkmale: [{ typ: "iban", wert: "DE00999900000000000000" }], now: 2 }).regeln;
  assert.equal(confidence(scoreSenders(r, "DE00 9999 0000 0000 0000 00")), "niedrig");
});

test("Zusammenführen: jüngere Änderung gewinnt, Löschung bleibt", () => {
  const rule = (name, ordner, geaendert) => ({ name, ordner, geaendert, erkennung: { eines: [name] } });
  const local = { absender: [rule("Alpha", "a/neu", 20), rule("Gamma", "g", 5)], dokumentarten: { X: ["x"] } };
  const remote = { absender: [rule("Alpha", "a/alt", 10), rule("Beta", "b", 10), rule("Gamma", "g", 5)], dokumentarten: { X: ["y"] }, geloescht: { "a-gamma": 8 } };
  const m = mergeRegeln(local, remote);
  assert.deepEqual(m.absender.map(r => r.name).sort(), ["Alpha", "Beta"]);
  assert.equal(m.absender.find(r => r.name === "Alpha").ordner, "a/neu");
  assert.deepEqual(m.dokumentarten.X.sort(), ["x", "y"]);
});
test("Unvollständige regeln.json wird ergänzt", () => {
  const r = normalizeRegeln({ absender: [{ name: "Nur Name" }, null] });
  assert.equal(r.absender[0].id, "a-nur-name");
  assert.deepEqual(r.absender[0].erkennung.iban, []);
  assert.deepEqual(normalizeRegeln(null).absender, []);
});

test("Absender von Hand geändert: Zielordner folgt (Regel > vorhandener Ordner > neuer Ordner im Bereich), von Hand gewählter Ordner bleibt", () => {
  const paths = ["03_Finanzen", "03_Finanzen/Musterbank", "06_Wohnen", "06_Wohnen/Musterwerke", "06_Wohnen/Stadtwerke Nord", "01_Gesundheit/Arzt"];
  const base = { vorher: "Musterwerke", pfad: ["06_Wohnen", "Musterwerke"], paths };
  const r = normalizeRegeln({ absender: [{ name: "Musterwerke", ordner: "06_Wohnen/Musterwerke" }, { name: "Musterbank", ordner: "03_Finanzen/Musterbank" }] });
  assert.deepEqual(senderFolder(r, { ...base, absender: "Musterbank" }), ["03_Finanzen", "Musterbank"], "Regel");
  assert.deepEqual(senderFolder(r, { ...base, absender: "Stadtwerke Nord GmbH" }), ["06_Wohnen", "Stadtwerke Nord"], "vorhandener Ordner im Bereich");
  assert.deepEqual(senderFolder(r, { ...base, absender: "Stadtwerke Süd / Abt. 3" }), ["06_Wohnen", "Stadtwerke Süd Abt. 3"], "neuer Absenderordner statt Ordner des alten Absenders");
  assert.deepEqual(senderFolder(r, { ...base, absender: "Neu", itemPath: "01_Gesundheit/Arzt" }), ["01_Gesundheit", "Arzt"], "gewählter Ordner aus der Liste");
  assert.equal(senderFolder(r, { ...base, absender: "Stadtwerke Süd", pfadManuell: true }), null, "von Hand gewählter Ordner hat Vorrang");
  assert.equal(senderFolder(r, { ...base, absender: "Musterbank", pfadManuell: true }), null, "auch vor einer Regel");
  assert.equal(senderFolder(r, { ...base, absender: "Musterwerke Energie GmbH", vorher: "Musterwerke Energie GmbH" }), null);
  assert.equal(senderFolder(r, { absender: "Praxis Neu", vorher: "Dr. Alt", pfad: ["01_Gesundheit", "Arzt"], paths }), null, "Sammelordner (kein Absenderordner) bleibt");
  assert.deepEqual(senderFolder(r, { absender: "Praxis Neu", vorher: "", pfad: ["01_Gesundheit"], paths }), ["01_Gesundheit", "Praxis Neu"]);
  assert.equal(senderFolder(r, { absender: "Wer auch immer", vorher: "", pfad: ["_Eingang"], paths }), null, "ohne Bereich kein Vorschlag");
});
