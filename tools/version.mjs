/* Schreibt Prüfsummen der App-Dateien und Bibliotheken in sw.js, damit Updates bei den Geräten ankommen.
   Vor jedem Commit mit geänderten Dateien ausführen (ein Test prüft das). */
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const walk = p => statSync(root + p).isDirectory() ? readdirSync(root + p).sort().flatMap(n => walk(p + "/" + n)) : [p];
function digest(files) {
  const h = createHash("sha256");
  for (const f of files) {
    let data = readFileSync(root + f);
    if (f === "sw.js") data = data.toString().replace(/_VERSION = "[^"]*";/g, "");
    h.update(f).update(data);
  }
  return h.digest("hex").slice(0, 10);
}
export const versions = () => ({
  APP_VERSION: digest(["index.html", "config.js", "manifest.webmanifest", "sw.js", ...walk("css"), ...walk("js"), ...walk("icons")]),
  VENDOR_VERSION: digest(walk("vendor").filter(f => !f.endsWith(".md")))
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const v = versions();
  let sw = readFileSync(root + "sw.js", "utf8");
  for (const [k, val] of Object.entries(v)) sw = sw.replace(new RegExp(`const ${k} = "[^"]*";`), `const ${k} = "${val}";`);
  writeFileSync(root + "sw.js", sw);
  console.log(v);
}
