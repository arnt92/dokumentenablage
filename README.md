# Dokumentenablage

Eine kleine Web-App, die Briefe, Rechnungen und Bescheide in dein OneDrive sortiert. Für das iPhone
(als App auf dem Home-Bildschirm) und für Windows-Browser. Kein Server, kein Abo: Texterkennung und Regeln
laufen auf deinem Gerät.

## Was die App kann

- Dokumente fotografieren (Ränder werden erkannt, Ecken verschiebbar, Foto und einzelne Seiten drehbar) oder Bilder und PDF hochladen
- mehrere Dokumente im Stapel sammeln, auch ohne Netz, und später ablegen
- Texterkennung auf dem Gerät (Deutsch); PDFs mit Textebene werden direkt gelesen
- Absender, Dokumentart, Datum und Zielordner vorschlagen und aus deinen Bestätigungen lernen
  ([Regeln](docs/regeln.md))
- Dateinamen der Form `JJJJ-MM-TT_Absender_Dokumentart.pdf`
- vor dem Anlegen eines neuen Ordners nachfragen
- doppelte Dateien in der ganzen Dokumentenablage erkennen
- vor dem Ablegen auch inhaltlich prüfen (neues Foto eines schon abgelegten Briefs): Dateien mit demselben
  Datum im Namen werden verglichen; bei Verdacht wählst du „Nicht ablegen“, „Trotzdem ablegen“ oder
  „Vorhandene ersetzen“
- „Eingang sortieren“: Dateien aus `_Eingang` umbenennen und verschieben; byte-gleiche Doppelte wandern in den
  OneDrive-Papierkorb. Liegt eine Datei inzwischen nicht mehr unverändert im Eingang, wird sie nicht angefasst
- freiwillig: Vorschläge zusätzlich von der Claude API

Voraussetzung: ein persönliches Microsoft-Konto, iOS 16.4 oder neuer bzw. ein aktueller Browser.

## Einrichtung

### 1. GitHub Pages einschalten

Im Repository: **Settings → Pages → Build and deployment → Deploy from a branch**, Branch **main**, Ordner
**/ (root)**, **Save**. Nach ein, zwei Minuten läuft die App unter
<https://arnt92.github.io/dokumentenablage/>.

### 2. App bei Microsoft registrieren (einmalig, kostenlos)

1. <https://entra.microsoft.com> (oder das Azure-Portal) öffnen und mit deinem Microsoft-Konto anmelden.
   Meldet Microsoft, dass du kein Verzeichnis hast, muss zuerst ein kostenloses Azure-Konto angelegt werden.
2. **App-Registrierungen → Neue Registrierung**.
3. Name: `Dokumentenablage`.
4. Unterstützte Kontotypen: **Nur persönliche Microsoft-Konten**.
5. Umleitungs-URI: Plattform **Single-Page-Anwendung (SPA)**, Adresse
   `https://arnt92.github.io/dokumentenablage/` (genau so, mit Schrägstrich am Ende).
6. **Registrieren**, dann die **Anwendungs-ID (Client)** kopieren.

Ein geheimer Clientschlüssel wird nicht gebraucht. Die Berechtigungen (`Files.ReadWrite`, `User.Read`,
`offline_access`) fragt die App beim ersten Anmelden ab.

### 3. In der App eintragen

App öffnen, Client-ID einfügen, **Speichern**, **Bei Microsoft anmelden**.

Auf dem iPhone zuerst in Safari **Teilen → Zum Home-Bildschirm** wählen und dann die App über das neue Symbol
öffnen und dort einrichten (die App vom Home-Bildschirm hat einen eigenen Speicher).

Wer die Client-ID nicht auf jedem Gerät eintippen will, kann sie in `config.js` eintragen (sie ist nicht
geheim), danach `npm run stamp` und committen.

### 4. Ordner in OneDrive

Die App erwartet den Ordner `00_Dokumente_` mit `_Eingang` und deinen Bereichen (`01_Gesundheit`,
`02_Versicherungen` …). Name und Ort lassen sich in den Einstellungen ändern. Regeln und Datei-Index liegen
unter `Apps/Dokumentenablage/`.

### 5. Freiwillig: KI

Einstellungen → **KI verwenden** → API-Schlüssel von <https://platform.claude.com> eintragen. Der Schlüssel
bleibt nur im Speicher dieses Geräts. Dann gehen Dokumentbild bzw. PDF, erkannter Text, Ordnernamen und
Absendernamen zur Einordnung an die Claude API. Die Kosten werden grob geschätzt und je Monat angezeigt;
ein Ausgabenlimit stellst du in der Claude-Konsole ein. Fällt die KI aus, gelten still die Regeln.

## Datenschutz

Dokumente liegen nur auf deinem Gerät (Stapel) und in deinem OneDrive. Die App lädt keine Bibliotheken von
fremden Servern. Eine Content-Security-Policy erlaubt Verbindungen nur zu Microsoft und zur Claude API.
Im Repository stehen keine persönlichen Daten; bitte so lassen.

## Gut zu wissen

- Microsoft begrenzt die Anmeldung reiner Browser-Apps auf 24 Stunden. Danach (vor allem auf dem iPhone) kann
  die App um erneutes **Anmelden** bitten. Der Stapel bleibt erhalten.
- Ohne Netz geht: fotografieren, Texterkennung, prüfen. Ablegen geht erst wieder online.
- Nach dem ersten Öffnen lädt die App einmalig rund 8 MB für die Texterkennung.

## Entwicklung

Kein Build-Schritt. Lokal ansehen: `python3 -m http.server` und `http://localhost:8000` öffnen.

- Nach jeder Änderung an App oder `vendor/`: `npm run stamp` (setzt die Version in `sw.js`, damit die Geräte
  das Update bekommen)
- Tests: `npm test` (Node ab 20; die Browser-Tests brauchen Playwright mit Chromium). Microsoft- und
  Claude-Dienste werden darin nachgebaut.
- Bibliotheken: [vendor/README.md](vendor/README.md)
