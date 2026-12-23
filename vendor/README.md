# Mitgelieferte Bibliotheken

Alles liegt lokal, damit die App nicht von fremden Servern abhängt.

| Ordner | Paket | Version | Lizenz | Dateien |
|---|---|---|---|---|
| `msal/` | @azure/msal-browser | 4.30.0 | MIT | `lib/msal-browser.min.js` |
| `pdfjs/` | pdfjs-dist | 4.10.38 | Apache-2.0 | `legacy/build/pdf.min.mjs`, `pdf.worker.min.mjs`, `cmaps/`, `standard_fonts/` |
| `tesseract/` | tesseract.js | 7.0.0 | Apache-2.0 | `dist/tesseract.esm.min.js`, `dist/worker.min.js` |
| `tesseract/core/` | tesseract.js-core | 7.0.0 | Apache-2.0 | `tesseract-core-{,simd-,relaxedsimd-}lstm.wasm.js` |
| `tesseract/lang/` | tessdata_fast (GitHub tesseract-ocr, main) | Stand 2026-12 | Apache-2.0 | `deu.traineddata`, mit `gzip -9 -n` gepackt |
| `anthropic/` | @anthropic-ai/sdk | 1.25.0 | siehe `anthropic/LICENSE` | ein ESM-Bündel |

Die Lizenztexte liegen jeweils daneben. Am Ende der Dateien wurde nur der Verweis auf Source-Maps entfernt
(msal, tesseract).

## Aktualisieren

```sh
npm pack <paket>@<version>     # in einem leeren Ordner, dann entpacken und die Dateien oben kopieren
curl -LO https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/deu.traineddata
```

Claude-SDK (einmaliges Bündeln mit esbuild 0.28.2, in einem leeren Ordner):

```sh
npm install @anthropic-ai/sdk@1.25.0 esbuild@0.28.2
echo 'export { default } from "@anthropic-ai/sdk";' > entry.mjs
npx esbuild entry.mjs --bundle --format=esm --platform=browser --target=es2022,safari16 \
  --minify --legal-comments=eof --outfile=anthropic-sdk.mjs
```

Danach `npm run stamp` und die Tests laufen lassen. Ändern sich die Kern-Dateinamen von tesseract.js, auch die
Liste in `sw.js` anpassen.
