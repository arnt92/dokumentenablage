import { test } from "node:test";
import assert from "node:assert/strict";
import { nameHasDate, senderAliases, rankCandidates, compareTexts, features, jaccard, cosine, verdict, pickHit } from "../../js/similar.js";

const f = (id, name, path) => ({ id, name, path });
const meta = { datum: "2026-12-17", absender: "Muster-Leasing Bank", art: "Rechnung" };
const regeln = { absender: [{ id: "a-muster-leasing-bank", name: "Muster-Leasing Bank", ordner: "07_Fahrzeuge/Wagen", alias: ["MLB Finanz"], erkennung: { eines: ["Musterauto Leasing", "musterleasing.example", "4711-0815"] } }] };

test("Datum im Namen in verschiedenen Schreibweisen", () => {
  for (const n of ["2026-12-17_x.pdf", "Rechnung vom 17.12.2026.pdf", "Scan 20261217.jpg", "Brief_17.12.26.pdf", "x 2026-12-17 y.pdf"]) assert.ok(nameHasDate(n, "2026-12-17"), n);
  for (const n of ["2026-12-18_x.pdf", "120261217.pdf", "7.12.2026.pdf", "Rechnung.pdf"]) assert.ok(!nameHasDate(n, "2026-12-17"), n);
  assert.ok(nameHasDate("vom 5.3.2026.pdf", "2026-03-05"));
  assert.ok(!nameHasDate("2026-12-17_x.pdf", ""));
});

test("Aliase: Stichworte und Web-Adresse, keine Nummern", () => {
  const a = senderAliases(regeln, "muster leasing bank");
  for (const x of ["MLB Finanz", "Musterauto Leasing", "musterleasing"]) assert.ok(a.includes(x), x);
  assert.ok(!a.includes("4711-0815"));
  assert.ok(senderAliases(regeln, "Musterauto-Leasing").includes("Muster-Leasing Bank"), "vom Alias zur Regel");
});

test("Kandidaten: nur gleiches Datum, gewichtet, höchstens drei, ohne Eingang", () => {
  const files = [
    f("1", "2026-12-17_Stadtwerke_Schreiben.pdf", "06_Wohnen"),
    f("2", "2026-12-17_musterauto leasing_Rechnung.pdf", "07_Fahrzeuge/Wagen/Leasing Rechnung"),
    f("3", "2026-12-17_Andere_Rechnung.pdf", "07_Fahrzeuge/Wagen"),
    f("4", "Kontoauszug vom 17.12.2026.pdf", "03_Finanzen"),
    f("5", "2026-11-17_Muster-Leasing-Bank_Rechnung.pdf", "07_Fahrzeuge/Wagen"),
    f("6", "2026-12-17_Muster-Leasing-Bank_Rechnung.pdf", "_Eingang"),
    f("7", "2026-12-17_Notiz.docx", "07_Fahrzeuge/Wagen"),
    f("selbst", "2026-12-17_Muster-Leasing-Bank_Rechnung.pdf", "07_Fahrzeuge/Wagen")
  ];
  const r = rankCandidates(files, { targetPath: "07_Fahrzeuge/Wagen", meta, regeln, selfId: "selbst" });
  assert.equal(r.length, 3);
  assert.deepEqual(r.slice(0, 2).map(x => x.file.id).sort(), ["2", "3"]);
  assert.equal(r.find(x => x.file.id === "2").sender, 3, "Alias, Leerzeichen und Groß/Klein egal");
  assert.ok(r.every(x => !["5", "6", "7", "selbst"].includes(x.file.id)));
});

const rechnung = (nr, betrag, extra = "") => `Muster Leasing Bank GmbH Am Hang 1 Musterstadt
Rechnung Nr. ${nr} Datum 17.12.2026
Sehr geehrte Damen und Herren, für Ihr Fahrzeug mit dem Kennzeichen MU-ST 100 berechnen wir die monatliche Leasingrate
Zeitraum Januar Nettobetrag 200,00 Umsatzsteuer 19,00 % 38,00 Gesamtbetrag ${betrag} Euro
Der Betrag wird zum Fälligkeitstag eingezogen. ${extra}`;

test("Merkmale: Nummern und Beträge, Prozentsätze zählen nicht", () => {
  const x = features(rechnung("2026 000123", "1.238,00"));
  assert.ok(x.refs.has("2026000123"));
  assert.ok(x.amounts.has(123800) && x.amounts.has(3800) && !x.amounts.has(1900));
});

test("Ähnlichkeit: gleiches Dokument trotz Lesefehlern, andere Dokumente nicht", () => {
  const a = rechnung("900123", "238,00");
  assert.equal(jaccard(a, a), 1);
  assert.ok(cosine(a, a) > 0.999);
  const ocr = a.replace("Fahrzeug", "Fahrzeuq").replace("monatliche", "rnonatliche").replace("Hang", "Hanq");
  assert.equal(compareTexts(a, ocr).level, "hoch");
  assert.equal(compareTexts(a, "Kurzer Rest Rechnung Nr. 900123 über 238,00 Euro, sonst ist fast alles unlesbar geworden im Bild").level === "verschieden", false);
  assert.equal(compareTexts(a, rechnung("900124", "310,50")).level, "verschieden", "andere Nummer und anderer Betrag");
  assert.notEqual(compareTexts(a, rechnung("900124", "238,00")).level, "hoch", "andere Nummer: nie 'hoch'");
  const anders = "Stadtwerke Musterstadt Ablesung Ihres Wasserzählers. Bitte teilen Sie uns den Zählerstand bis Ende des Monats mit. Nutzen Sie dafür das Formular auf unserer Internetseite oder die beiliegende Karte. Ein Besuch unserer Mitarbeiter ist nicht geplant, vielen Dank für Ihre Mithilfe bei der jährlichen Erfassung aller Verbrauchswerte im gesamten Versorgungsgebiet.";
  assert.equal(compareTexts(a, anders).level, "verschieden");
  assert.equal(compareTexts(a, "zu kurz").level, null);
});

test("Urteil: Name/Datum ohne Text; Textvergleich geht vor", () => {
  const cand = { dated: true, sameFolder: true, sameArt: true, score: 8 };
  assert.equal(verdict(cand, undefined), "mittel");
  assert.equal(verdict(cand, { level: "unklar" }), "mittel");
  assert.equal(verdict(cand, { level: "verschieden" }), null);
  assert.equal(verdict({ dated: true, sameFolder: false, sameArt: true }, undefined), null);
  assert.equal(verdict({ dated: true, sameFolder: false, sameArt: false }, { level: "hoch" }), "hoch");
  assert.equal(pickHit([{ ...cand, cmp: undefined }, { dated: true, score: 1, cmp: { level: "hoch", jaccard: 0.9 } }]).level, "hoch");
});
