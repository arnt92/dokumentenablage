# Regeln (`regeln.json`)

Die Datei liegt in OneDrive unter `/Apps/Dokumentenablage/regeln.json` und gilt für alle Geräte.
Die App legt sie an, sobald es etwas zu speichern gibt. Du kannst sie auch selbst hochladen (UTF-8, gültiges JSON);
beim nächsten Start wird sie eingelesen. Alle Beispiele hier sind erfunden.

```json
{
  "version": 1,
  "absender": [
    {
      "id": "musterbank",
      "name": "Musterbank",
      "ordner": "03_Finanzen/Musterbank",
      "erkennung": {
        "alle": [],
        "eines": ["MUSTDE00XXX", "Musterbank eG"],
        "iban": ["DE00 0000 0000 0000 0000 00"],
        "nicht": []
      },
      "dokumentarten": { "Kontoauszug": ["Kontoauszug"] },
      "standardArt": "Schreiben",
      "gelernt": 0
    }
  ],
  "dokumentarten": {
    "Rechnung": ["Rechnung", "Rechnungsnummer"],
    "Bescheid": ["Bescheid"]
  },
  "ordnerHinweise": [
    { "stichworte": ["Arzt", "Praxis"], "ordner": "01_Gesundheit/Arzt" }
  ]
}
```

## Felder je Absender

| Feld | Bedeutung |
|---|---|
| `id` | eindeutig; fehlt sie, wird sie aus dem Namen gebildet |
| `name` | Anzeigename, landet im Dateinamen |
| `ordner` | Zielordner ab der Dokumentenwurzel, mit `/` |
| `alias` | freiwillig: weitere Namen des Absenders (Liste), für die Duplikatsuche |
| `erkennung.alle` | alle diese Wörter müssen vorkommen |
| `erkennung.eines` | Stichworte; jeder Treffer gibt Punkte |
| `erkennung.iban` | IBANs des Absenders (stärkstes Merkmal) |
| `erkennung.nicht` | kommt eines davon vor, passt der Absender nicht |
| `dokumentarten` | nur für diesen Absender: Art → Stichworte (hat Vorrang) |
| `standardArt` | gilt, wenn kein Stichwort passt |
| `gelernt` | wie oft bestätigt; entscheidet bei Punktgleichstand |
| `geaendert` | setzt die App (Zeitstempel); die jüngere Änderung gewinnt beim Zusammenführen |

Oben zusätzlich: `dokumentarten` (für alle Absender, ergänzt das eingebaute Wörterbuch in `js/rules.js`),
`ordnerHinweise` (Ordnervorschlag, wenn kein Absender passt) und `geloescht` (setzt die App, damit gelöschte
Regeln nicht von einem anderen Gerät zurückkommen).

## So wird erkannt

**Text vereinheitlichen:** Groß-/Kleinschreibung egal; ä/ae, ö/oe, ü/ue, ß/ss gleich; Lesefehler 0/O und 1/l/I
werden toleriert; fehlende oder zusätzliche Leerzeichen zwischen den Wörtern eines Stichworts auch.
Stichworte passen ab Wortanfang („Rechnung“ passt auf „Rechnungsnummer“, nicht auf „Abrechnung“);
Stichworte bis 4 Zeichen nur als ganzes Wort. IBANs werden ohne Leerzeichen verglichen.

**Punkte:** IBAN 10, Stichwort aus `eines` 5 (höchstens drei), jedes Wort aus `alle` 4, Name des Absenders 4
(nur wenn er nicht schon in einem Stichwort steckt), Treffer im Briefkopf +2. Merkmale, die mehrere Absender
haben, werden durch deren Anzahl geteilt.

**Sicherheit:** *hoch* ab 9 Punkten mit mindestens 3 Punkten Abstand zum Zweiten, *mittel* ab 5 Punkten mit
Abstand 2, sonst *niedrig* (die App fragt dann nach).

**Ohne passende Regel:** Kommt der Name eines vorhandenen Ordners im Text vor, wird dieser vorgeschlagen.
Sonst greift `ordnerHinweise`, sonst `_Eingang`.

**Datum:** zuerst „…datum:“, dann „vom“/„den“/„Stand“, dann ein Datum im Briefkopf (rechts bevorzugt), dann das
späteste Datum, das nicht in der Zukunft liegt, sonst das Aufnahmedatum. Geburts-, Fälligkeits- und
„gültig bis“-Daten zählen nicht.

**Dateiname:** `JJJJ-MM-TT_Absender_Dokumentart.ext`. Wörter mit Bindestrich, keine Leerzeichen oder
Unterstriche innerhalb von Absender und Art.

## Lernen

Beim Ablegen legt die App eine Regel an oder ergänzt sie: Ordner, IBAN, Firmenzeile, Name, Web-Adresse,
Kunden-/Vertragsnummer. Was gemerkt wird, steht im Prüfbildschirm unter „Beim Ablegen merken“ und ist einzeln
abwählbar. IBANs hinter „von Ihrem Konto …“ (vermutlich deine eigene), Rechnungsnummern und Adressen von
Gratis-Postfächern werden nicht übernommen. Ansehen, ändern und löschen: Einstellungen → Regeln.
