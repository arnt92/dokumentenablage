/* Alle Bildschirme. */
import { S, views, render, go, h, svg, I, sheet, toast, pl, timeLabel, topbar, backBtn, crumb } from "./ui.js";
import * as intake from "./intake.js";
import * as filing from "./filing.js";
import * as store from "./store.js";
import * as fi from "./fileindex.js";
import * as auth from "./auth.js";
import { ls, clientId, rootPath, apiKey, aiEnabled, costThisMonth } from "./settings.js";
import { allArten, findFirm, ruleId, fold, FEATURE_LABEL, normalizeRegeln, senderFolder } from "./rules.js";
import { cleanName, cleanFolder, safeName, shortFirm } from "./names.js";
import { persist, unsaved, saveError } from "./stack.js";

const gear = () => h("button", { class: "iconbtn", "aria-label": "Einstellungen", onclick: () => go("settings") }, svg(I.gear, 26));
const webLink = d => d.webUrl && d.webUrl.startsWith("https://") ? d.webUrl : "";

/* ---------- Eingabeelemente ---------- */
const filesInput = () => h("input", { type: "file", accept: "image/*,application/pdf", multiple: true, onchange: e => { const fs = Array.from(e.target.files || []); e.target.value = ""; if (fs.length) intake.handleFiles(fs); } });
const uploadInput = cls => h("label", { class: (cls === "link" ? "link ulink" : "btn " + cls) + " only-mobile", role: "button" }, cls === "link" ? null : svg(I.up, 24), "Datei hochladen", filesInput());
const dropzone = small => h("label", { class: "dz only-desk" + (small ? " small" : ""), role: "button" }, svg(I.up, small ? 28 : 44), h("b", {}, "Dateien hierher ziehen oder klicken"), h("span", { class: "muted" }, "Bilder und PDF, auch mehrere. Strg+V fügt aus der Zwischenablage ein."), filesInput());
const camInput = (cls, label, icon, target, back, replace = null) => h("label", { class: "btn " + cls, role: "button" }, icon ? svg(icon, 24) : null, label,
  h("input", { type: "file", accept: "image/*", capture: "environment", "data-cam": "1", onchange: e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) intake.takePhoto(f, target, back, replace); } }));
const retakeInput = () => h("label", { class: "btn sec", role: "button" }, svg(I.cam, 22), "Neu aufnehmen",
  h("input", { type: "file", accept: "image/*", capture: "environment", "data-retake": "1", onchange: e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) intake.retake(f); } }));

/* Stapel nicht auf dem Gerät gesichert: deutlich, mit Knopf zum erneuten Sichern */
const saveBanner = () => unsaved.size ? h("div", { class: "banner bad", role: "alert" }, h("span", {}, saveError()),
  h("button", { onclick: () => { S.docs.filter(d => unsaved.has(d.id)).forEach(d => persist(d)); } }, "Nochmal sichern")) : null;
const banners = () => [
  saveBanner(),
  auth.expired() ? h("div", { class: "banner" }, h("span", {}, "Anmeldung abgelaufen."), h("button", { onclick: filing.doLogin }, "Neu anmelden")) : null,
  clientId() && !auth.signedIn() && !auth.expired() ? h("div", { class: "banner" }, h("span", {}, "Nicht bei Microsoft angemeldet."), h("button", { onclick: filing.doLogin }, "Anmelden")) : null,
  !clientId() ? h("div", { class: "banner" }, h("span", {}, "OneDrive ist noch nicht eingerichtet."), h("button", { onclick: () => go("setup") }, "Einrichten")) : null,
  S.authError ? h("div", { class: "note" }, S.authError) : null,
  !navigator.onLine ? h("div", { class: "note" }, "Ohne Netz: Du kannst weiter Fotos in den Stapel aufnehmen und später ablegen.") : null,
  store.data.indexError && auth.signedIn() && navigator.onLine ? h("div", { class: "note" }, store.data.indexError) : null,
  store.data.regelnError && auth.signedIn() && navigator.onLine ? h("div", { class: "note" }, "Regeln nicht abgeglichen: " + store.data.regelnError) : null
];

/* ---------- Einrichtung ---------- */
function vSetup() {
  const inp = h("input", { class: "field", type: "text", id: "clientId", value: clientId(), placeholder: "00000000-0000-0000-0000-000000000000", autocapitalize: "off", autocorrect: "off", spellcheck: "false", "aria-label": "Client-ID" });
  return [topbar("Einrichtung", ls.get("setupSeen") ? backBtn("settings") : null),
    h("div", { class: "body form" },
      h("p", { style: "margin:0" }, "Damit die App in dein OneDrive ablegen kann, braucht sie die Client-ID deiner Microsoft-App-Registrierung."),
      h("label", {}, h("div", { class: "label" }, "Client-ID (Anwendungs-ID)"), inp),
      h("div", { class: "muted small" }, "Als Redirect-URI (Plattform „Single-Page-Anwendung“) muss dort genau diese Adresse stehen:"),
      h("div", { class: "note", style: "word-break:break-all;user-select:all" }, auth.redirectUri()),
      h("div", { class: "muted small" }, "Schritt für Schritt steht das in der Datei README.md.")),
    h("div", { class: "foot" },
      h("button", { class: "btn", onclick: async () => {
        const v = inp.value.trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) { toast("Das sieht nicht wie eine Client-ID aus."); return; }
        ls.set("clientId", v); ls.set("setupSeen", true);
        try { await auth.initAuth(v); S.authError = ""; } catch (e) { S.authError = "Anmeldung nicht möglich: " + String(e.message || e).slice(0, 120); }
        go("home");
        const { syncAll } = await import("./main.js"); syncAll();
      } }, "Speichern"),
      h("button", { class: "link", onclick: () => { ls.set("setupSeen", true); go("home"); } }, "Später einrichten"))];
}

/* ---------- Mehrere Seiten sichtbar machen ---------- */
const pageCount = d => d.numPages || d.pages.length;
/* Vorschaubild; ab zwei Seiten als versetzter Stapel mit Seitenzahl */
const docThumb = d => {
  const n = pageCount(d), front = h("span", { class: "dthumb" }, h("img", { src: d.pages[0].url, alt: "" }));
  if (n < 2) return front;
  const sheetBehind = i => h("span", { class: "leaf l" + i }, d.pages[i] ? h("img", { src: d.pages[i].url, alt: "" }) : null);
  return h("span", { class: "dstack" }, n > 2 ? sheetBehind(2) : null, sheetBehind(1), front, h("span", { class: "pcount", "aria-hidden": "true" }, String(n)));
};
const pageLabel = d => { const n = pageCount(d); return n > 1 ? h("b", { class: "pages" }, `${n} Seiten`) : "1 Seite"; };
/* Prüfansicht: große Vorschau, ab zwei Seiten mit Hinweis und Seitenleiste */
function pagePreview(d) {
  const n = pageCount(d);
  if (S.pv?.id !== d.id || !d.pages[S.pv.i]) S.pv = { id: d.id, i: 0 };
  const big = h("img", { src: d.pages[S.pv.i].url, alt: `Seite ${S.pv.i + 1}` }), box = h("div", { class: "preview" }, big);
  if (n < 2) return [box];
  const minis = d.pages.map((p, i) => h("button", { class: "pmini", type: "button", "aria-label": `Seite ${i + 1} zeigen`, "aria-current": i === S.pv.i ? "true" : null, onclick: e => {
    S.pv.i = i; big.src = p.url; big.alt = `Seite ${i + 1}`;
    minis.forEach(m => m.removeAttribute("aria-current")); e.currentTarget.setAttribute("aria-current", "true");
  } }, h("img", { src: p.url, alt: "" }), h("span", { class: "n" }, i + 1)));
  const strip = h("div", { class: "pstrip", role: "group", "aria-label": "Seiten" }, minis, n > d.pages.length ? h("span", { class: "pmore" }, `+${n - d.pages.length} weitere`) : null);
  requestAnimationFrame(() => { const m = minis[S.pv.i]; strip.scrollLeft = m.offsetLeft - (strip.clientWidth - m.offsetWidth) / 2; });
  return [h("div", { class: "mphead" }, `Dokument mit ${n} Seiten – wird als eine PDF abgelegt`), box, strip];
}

/* ---------- Start und Stapel ---------- */
const eingangBtn = cls => {
  const E = S.eingang; if (!E?.ok.length) return null;
  const marks = ls.get("eingangMarks", {}), marked = E.ok.filter(f => marks[f.id]).length;
  return [h("button", { class: "btn " + cls, onclick: intake.importEingang }, svg(I.up, 24), "Eingang sortieren", h("span", { class: "cnt" }, String(E.ok.length))),
    marked ? h("div", { class: "muted small hint" }, `${marked} davon vermutlich schon abgelegt`) : null,
    E.skip ? h("div", { class: "muted small hint" }, `${pl(E.skip, "weitere Datei", "weitere Dateien")} nicht unterstützt`) : null];
};
const signInBtn = () => clientId() && !auth.signedIn() ? h("button", { class: "btn sec", onclick: filing.doLogin }, auth.expired() ? "Neu anmelden" : "Bei Microsoft anmelden") : null;

function vHome() {
  const docs = S.docs, n = docs.length, hasIn = !!S.eingang?.ok.length;
  if (!n) {
    const recent = S.recent.length ? h("div", { class: "recent" }, h("h3", {}, "Zuletzt abgelegt"), S.recent.map(r => h("div", { class: "row" }, h("span", {}, r.pfad), h("span", {}, timeLabel(r.ts))))) : null;
    return [topbar("Ablage", null, gear()), banners(),
      h("div", { class: "hero" }, h("div", { class: "ring only-mobile" }, svg(I.scan, 52)), h("h2", {}, "Dokument ablegen"), h("p", { class: "only-mobile" }, "Foto machen, Ordner wird vorgeschlagen, du bestätigst."), h("p", { class: "only-desk" }, "Datei hineinziehen, Ordner wird vorgeschlagen, du bestätigst."), dropzone(false)),
      h("div", { class: "foot" }, store.data.indexBusy && !store.data.indexReady ? h("div", { class: "muted small hint" }, "Dokumente werden erfasst …") : null,
        eingangBtn(""), h("div", { class: "only-mobile col" }, camInput(hasIn ? "sec" : "", "Dokument scannen", I.cam, "new", "home"), uploadInput("sec")),
        signInBtn(), recent ? h("div", { style: "height:8px" }) : null, recent)];
  }
  const list = h("div", { class: "list" }, docs.map((d, i) => h("button", { class: "item", onclick: () => { S.di = i; go("doc"); } },
    docThumb(d),
    h("span", { style: "flex:1" }, h("b", {}, `Dokument ${i + 1}`), h("div", { class: "muted small" }, d.kind === "eingang" ? "Aus dem Eingang, " + (d.etype === "pdf" ? "PDF" : "Bild") + (pageCount(d) > 1 ? ", " : "") : d.kind === "pdf" ? "PDF, " : null, d.kind === "eingang" && pageCount(d) < 2 ? null : pageLabel(d), d.status === "fail" ? ", nicht abgelegt" : null)),
    svg(I.chev, 20))));
  const last = docs[n - 1];
  return [topbar("Stapel", null, gear()), banners(),
    h("div", { class: "body" }, dropzone(true), eingangBtn("sec"), list, h("div", { class: "muted small hint" }, pl(n, "Dokument", "Dokumente") + ". Antippen zeigt die Seiten.")),
    h("div", { class: "foot" },
      h("button", { class: "btn", onclick: intake.analyzeAll }, n > 1 ? `Weiter (${n} Dokumente)` : "Weiter"),
      h("div", { class: "row2 only-mobile" }, camInput("sec", "Seite hinzufügen", I.plus, last.kind !== "scan" ? "new" : last.id, "home"), camInput("sec", "Neues Dokument", I.cam, "new", "home")),
      uploadInput("link"))];
}
/* Seite entfernen (nur aus der Großansicht). Rückgängig bleibt 12 s stehen. Die letzte Seite wird erst nach Rückfrage entfernt. */
async function removePage(d, i) {
  if (d.pages.length === 1) {
    if (await sheet({ title: `Dokument ${S.docs.indexOf(d) + 1} löschen?`, text: "Es ist die einzige Seite. Das Dokument wird aus dem Stapel gelöscht. In OneDrive wird nichts gelöscht.", ok: "Löschen" }) !== "ok") return;
    intake.dropDoc(d); toast("Dokument entfernt"); go("home"); return;
  }
  const [rm] = d.pages.splice(i, 1);
  intake.invalidate(d); persist(d);
  let undone = false;
  toast(`Seite ${i + 1} entfernt`, () => { undone = true; d.pages.splice(Math.min(i, d.pages.length), 0, rm); intake.invalidate(d); persist(d); if (S.screen === "doc") render(); }, 12000);
  setTimeout(() => { if (!undone) URL.revokeObjectURL(rm.url); }, 13000);
  S.di = S.docs.indexOf(d); go("doc");
}
const repageInput = (d, i, cls, label) => h("label", { class: cls, role: "button", "aria-label": `Seite ${i + 1} neu aufnehmen` }, svg(I.cam, cls === "pgnew" ? 18 : 22), label,
  h("input", { type: "file", accept: "image/*", capture: "environment", "data-repage": String(i), onchange: e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) intake.takePhoto(f, d.id, "doc", i); } }));
const rotateBtn = (d, i, cls, label) => h("button", { class: cls, type: "button", "aria-label": `Seite ${i + 1} drehen`, onclick: async e => {
  const b = e.currentTarget; if (b.disabled) return; b.disabled = true;
  try { await intake.rotatePage(d, i); } catch { toast("Die Seite konnte nicht gedreht werden."); }
  render();
} }, svg(I.rot, cls === "pgrot" ? 20 : 22), label);
/* Fotos: Antippen zeigt die Seite groß (dort Drehen und Entfernen), „Neu“ ersetzt sie durch ein neues Foto */
const pageGrid = d => h("div", { class: "thumbs" }, d.pages.map((p, i) => d.kind !== "scan"
  ? h("div", { class: "thumb" }, h("img", { src: p.url, alt: "" }), h("span", { class: "n" }, i + 1))
  : h("div", { class: "pgcell" },
    h("button", { class: "thumb", type: "button", "aria-label": `Seite ${i + 1} groß zeigen`, onclick: () => { S.pg = { id: d.id, i }; go("page"); } }, h("img", { src: p.url, alt: "" }), h("span", { class: "n" }, i + 1)),
    h("div", { class: "pgacts" }, repageInput(d, i, "pgnew", "Neu"), rotateBtn(d, i, "pgrot", null)))));
function vDoc() {
  const d = S.docs[S.di]; if (!d) { S.screen = "home"; return vHome(); }
  return [topbar("", backBtn("home", "Stapel")), banners().slice(0, 1),
    h("div", { class: "body" }, h("h2", { style: "margin:0" }, `Dokument ${S.di + 1} · ${pl(pageCount(d), "Seite", "Seiten")}`), pageGrid(d), h("div", { class: "muted small hint" }, d.kind === "eingang" ? `Datei „${d.origName}“ aus dem Eingang. Sie wird nur verschoben und umbenannt, nicht neu hochgeladen.` : d.kind === "pdf" ? `PDF-Datei „${d.origName}“, ${pl(d.numPages || d.pages.length, "Seite", "Seiten")}. Sie wird unverändert abgelegt, nur umbenannt.` : "Antippen zeigt eine Seite groß. Dort kannst du sie drehen oder entfernen. „Neu“ ersetzt sie durch ein neues Foto.")),
    h("div", { class: "foot" }, d.kind !== "scan" ? null : camInput("", "Seite hinzufügen", I.plus, d.id, "doc"),
      h("button", { class: "link", style: "color:var(--bad)", onclick: async () => { const eg = d.kind === "eingang", a = await sheet({ title: eg ? "Aus dem Stapel entfernen?" : `Dokument ${S.di + 1} löschen?`, text: eg ? "Die Datei bleibt im Eingang." : "Nur aus dem Stapel. In OneDrive wird nichts gelöscht.", ok: eg ? "Entfernen" : "Löschen" }); if (a) { intake.dropDoc(d); go("home"); } } }, d.kind === "eingang" ? "Aus dem Stapel entfernen" : "Dokument löschen"))];
}
/* Großansicht einer Seite: Drehen, neu aufnehmen, entfernen */
function vPage() {
  const d = S.docs.find(x => x.id === S.pg?.id), i = S.pg?.i, p = d?.pages[i];
  if (!p) { S.screen = d ? "doc" : "home"; return d ? vDoc() : vHome(); }
  const n = S.docs.indexOf(d) + 1;
  return [topbar("", backBtn(() => { S.di = n - 1; go("doc"); }, `Dokument ${n}`)),
    h("div", { class: "body" }, h("h2", { style: "margin:0" }, `Seite ${i + 1} von ${d.pages.length}`),
      h("div", { class: "preview big" }, h("img", { src: p.url, alt: `Seite ${i + 1}` }))),
    h("div", { class: "foot" }, rotateBtn(d, i, "btn sec", "Drehen"),
      h("div", { class: "row2" }, repageInput(d, i, "btn sec", "Neu aufnehmen"),
        h("button", { class: "btn sec danger", onclick: () => removePage(d, i) }, svg(I.trash, 22), "Seite entfernen")))];
}

/* ---------- Warten ---------- */
const spinner = (...extra) => h("div", { class: "center" }, h("div", { class: "spin" }), h("h2", { role: "status" }, S.busyText), ...extra);
const vBusy = () => [h("div", { class: "top" }), spinner()];
const vAnalyze = () => [h("div", { class: "top" }),
  spinner(S.progress != null ? h("div", { class: "bar", role: "progressbar" }, h("i", { style: `width:${Math.round(S.progress * 100)}%` })) : null, h("p", {}, "Die Texterkennung läuft auf deinem Gerät.")),
  h("div", { class: "foot" }, h("button", { class: "link", onclick: () => intake.abortCtl?.abort() }, "Abbrechen"))];
const vUpload = () => [h("div", { class: "top" }), spinner(h("p", {}, "Bitte die App geöffnet lassen."))];
function vError() {
  const E = S.err;
  return [h("div", { class: "top" }), h("div", { class: "center" }, h("h2", {}, "Das hat nicht geklappt"), h("p", { class: "errbox" }, E.text), h("p", {}, "Deine Seiten sind noch da.")),
    h("div", { class: "foot" }, h("button", { class: "btn", onclick: E.retry }, "Nochmal versuchen"), h("button", { class: "link", onclick: () => go(E.back) }, "Zurück"))];
}

/* ---------- Vorschläge und Prüfen ---------- */
const isNewPath = pfad => store.data.indexReady && fi.resolve(store.tree(), pfad).missing.length > 0;
function vOverview() {
  const rows = S.docs.map((d, i) => {
    const R = d.res; if (!R) return null;
    const unsure = R.low && !R.ok;
    return h("button", { class: "item card", onclick: () => { S.ri = i; S.backTo = "overview"; S.editName = false; go("review"); } },
      docThumb(d),
      h("span", { style: "flex:1;min-width:0" },
        h("div", { class: "small muted" }, `Dokument ${i + 1}`, pageCount(d) > 1 ? [" · ", pageLabel(d)] : null),
        h("div", { style: "font-weight:650;word-break:break-word" }, R.pfad.join("  ›  ")),
        h("div", { class: "small muted", style: "word-break:break-word" }, R.name),
        h("div", { style: "margin-top:4px;display:flex;gap:6px" }, unsure ? h("span", { class: "badge" }, "UNSICHER") : h("span", { class: "badge ok" }, R.ok ? "GEPRÜFT" : "SICHER"), isNewPath(R.pfad) ? h("span", { class: "badge" }, "NEU") : null)),
      svg(I.chev, 20));
  });
  const n = S.docs.filter(d => d.res && d.status !== "done").length;
  return [topbar("Vorschläge", backBtn("home", "Stapel")),
    h("div", { class: "body" }, h("div", { class: "list" }, rows), h("div", { class: "muted small hint" }, "Antippen, um Ordner oder Namen zu ändern.")),
    h("div", { class: "foot" }, h("button", { class: "btn", onclick: () => filing.putDocs(S.docs) }, n > 1 ? `Alle ablegen (${n})` : "Ablegen"))];
}

const curDoc = () => S.docs[S.ri];
function changed(d) { intake.updateName(d); persist(d); go("review"); }
function pickSender(d) {
  const R = d.res, known = store.data.regeln.absender.map(r => ({ label: r.name, sub: r.ordner, value: r.name }));
  const seen = new Set(known.map(k => fold(k.value)));
  for (const p of store.folderPathsNoInbox()) {
    const segs = p.split("/"), leaf = segs[segs.length - 1];
    if (segs.length > 1 && !seen.has(fold(leaf))) { seen.add(fold(leaf)); known.push({ label: leaf, sub: p, value: leaf, path: p }); }
  }
  const firm = shortFirm(findFirm(d.ocr?.text || "", d.ocr?.lines));
  openPick({
    title: "Absender", placeholder: "Suchen oder neu eingeben", items: known, allowNew: true,
    suggest: firm && !seen.has(fold(firm)) ? firm : "",
    onPick: (value, item) => {
      const vorher = R.absender; R.absender = value;
      /* Ordner passend zum neuen Absender; ein von Hand gewählter Ordner bleibt */
      const neu = senderFolder(store.data.regeln, { absender: value, vorher, pfad: R.pfad, pfadManuell: R.pfadManual, itemPath: item?.path, paths: store.folderPathsNoInbox() });
      if (neu) { R.pfad = intake.fitPath(neu.join("/")) || neu; R.low = false; R.reason = ""; }
      R.off = []; changed(d);
    }
  });
}
function pickArt(d) {
  const R = d.res;
  openPick({ title: "Dokumentart", placeholder: "Suchen oder neu eingeben", allowNew: true, items: Object.keys(allArten(store.data.regeln)).sort((a, b) => a.localeCompare(b, "de")).map(a => ({ label: a, value: a })), onPick: v => { R.art = v; changed(d); } });
}
function openPick(p) { S.pick = { ...p, back: S.screen }; go("pick"); }
function vPick() {
  const P = S.pick, list = h("div", { class: "list" }), extra = h("div", { class: "col" });
  const choose = (value, item) => { S.screen = P.back; P.onPick(value, item); };
  const input = h("input", { class: "field", type: "search", placeholder: P.placeholder, autocapitalize: "words", autocorrect: "off", "aria-label": P.title, oninput: () => fill() });
  const fill = () => {
    const q = input.value.trim(), f = fold(q);
    const hits = P.items.filter(i => !f || fold(i.label + " " + (i.sub || "")).includes(f)).slice(0, 80);
    list.replaceChildren(...hits.map(i => h("button", { class: "item", onclick: () => choose(i.value, i) }, h("span", {}, i.label, i.sub ? h("div", { class: "muted small" }, i.sub) : null))));
    list.hidden = !hits.length;
    const neu = [];
    if (P.allowNew && q && !P.items.some(i => fold(i.value) === f)) neu.push(h("button", { class: "btn sec", onclick: () => choose(q) }, `Neu: „${q}“`));
    if (P.suggest && !q) neu.push(h("button", { class: "btn sec", onclick: () => choose(P.suggest) }, `Aus dem Dokument: „${P.suggest}“`));
    extra.replaceChildren(...neu);
  };
  input.addEventListener("keydown", e => { if (e.key === "Enter" && input.value.trim() && P.allowNew) choose(input.value.trim()); });
  fill();
  return [topbar(P.title, backBtn(() => go(P.back))), h("div", { class: "body" }, input, extra, list)];
}

function learnBox(d) {
  const R = d.res, plan = filing.learnPlan(d);
  if (!plan) return null;
  const rule = store.data.regeln.absender.find(r => r.id === ruleId(R.absender)), path = R.pfad.join("/");
  if (rule && rule.ordner === path && !plan.merkmale.length) return null;
  const row = (key, label) => h("label", { class: "check-row" },
    h("input", { type: "checkbox", checked: !R.off.includes(key), disabled: key !== "ordner" && R.off.includes("ordner"), onchange: e => { R.off = e.target.checked ? R.off.filter(k => k !== key) : [...R.off, key]; persist(d); render(); } }),
    h("span", {}, label));
  return h("div", {}, h("div", { class: "label" }, "Beim Ablegen merken"), h("div", { class: "list" },
    row("ordner", `${R.absender} → ${path}`), plan.merkmale.map(m => row(m.typ + ":" + m.wert, `${FEATURE_LABEL[m.typ]}: ${m.wert}`))));
}
function vReview() {
  const d = curDoc(), R = d?.res;
  if (!R) { S.screen = "home"; return vHome(); }
  const single = S.docs.length === 1;
  const nameEl = S.editName
    ? h("input", { class: "field", type: "text", value: cleanName(R.name, R.datum, ""), autocapitalize: "off", autocorrect: "off", enterkeyhint: "done", "aria-label": "Dateiname",
      oninput: e => { R.name = e.target.value + intake.extOf(d); R.nameManual = true; },
      onblur: e => { R.name = cleanName(e.target.value, R.datum, intake.extOf(d)); R.nameManual = true; S.editName = false; persist(d); render(); },
      onkeydown: e => { if (e.key === "Enter") e.target.blur(); } })
    : h("button", { class: "name", "aria-label": "Dateiname ändern: " + R.name, onclick: () => { S.editName = true; render(); const i = document.querySelector("input.field"); if (i) { i.focus(); i.select(); } } }, h("span", { id: "fname" }, R.name), svg(I.edit, 20));
  const field = (k, v, onclick) => h("button", { class: "item", onclick, "aria-label": k + " ändern" }, h("span", { class: "k" }, k), h("span", { class: "v" }, v || "—"), svg(I.chev, 18));
  return [
    topbar("", backBtn(() => { S.editName = false; go(S.backTo || "home"); }, S.backTo === "overview" ? "Vorschläge" : "Stapel")),
    h("div", { class: "cols" }, h("div", { class: "colL" }, pagePreview(d)), h("div", { class: "colR" },
      h("div", { class: "body" },
        R.aiNote ? h("div", { class: "note" }, R.aiNote) : null,
        d.src === "eingang" && ls.get("eingangMarks", {})[d.eid] ? h("div", { class: "note" }, "Schon einmal übersprungen: liegt vermutlich schon ab als " + ls.get("eingangMarks", {})[d.eid]) : null,
        R.low && !R.ok ? h("div", { class: "note" }, (R.reason || "Ich bin mir nicht sicher.") + " Bitte Ordner und Absender prüfen.") : null,
        h("div", {}, h("div", { class: "label" }, "Ablegen in"), crumb(R.pfad, isNewPath(R.pfad))),
        R.alts.length ? h("div", {}, h("div", { class: "label" }, "Oder lieber hier?"), h("div", { class: "chips" },
          R.alts.map(a => h("button", { class: "chip", onclick: () => { R.pfad = a.split("/"); R.ok = true; R.pfadManual = true; S.editName = false; persist(d); render(); } }, a.replace(/\//g, "  ›  "))))) : null,
        h("button", { class: "link", onclick: () => { S.browse = []; go("browse"); } }, "Anderer Ordner …"),
        h("div", { class: "fields" },
          field("Absender", R.absender, () => pickSender(d)),
          field("Art", R.art, () => pickArt(d)),
          h("label", { class: "item" }, h("span", { class: "k" }, "Datum"), h("input", { type: "date", value: R.datum, "aria-label": "Datum", onchange: e => { if (e.target.value) { R.datum = e.target.value; R.datumQuelle = "von Hand"; changed(d); } } }))),
        h("div", {}, h("div", { class: "label" }, "Dateiname"), nameEl),
        h("div", { class: "desc small" }, R.source === "ki" ? "Vorschlag der KI. " + R.begruendung : "Vorschlag aus deinen Regeln und der Texterkennung." + (R.datumQuelle ? ` Datum: ${R.datumQuelle}.` : "")),
        learnBox(d)),
      h("div", { class: "foot" }, single
        ? h("button", { class: "btn", onclick: () => { R.ok = true; filing.putDocs(S.docs); } }, "In OneDrive ablegen")
        : h("button", { class: "btn", onclick: () => { R.ok = true; persist(d); go("overview"); } }, "Passt so"))))];
}

/* ---------- Ordnerwahl ---------- */
function vBrowse() {
  const tree = store.tree(), d = curDoc();
  let level = tree;
  for (const n of S.browse) level = level.find(x => x.n === n)?.k || [];
  const here = S.browse;
  const pick = segs => { d.res.pfad = segs; d.res.ok = true; d.res.pfadManual = true; d.res.reason = ""; d.res.low = false; d.res.off = []; persist(d); go("review"); };
  const results = h("div", { class: "list" }), browseBox = h("div", { class: "col" });
  const search = h("input", { class: "field", type: "search", placeholder: "Ordner suchen", "aria-label": "Ordner suchen", autocorrect: "off", oninput: () => {
    const q = fold(search.value);
    browseBox.hidden = !!q; results.hidden = !q;
    results.replaceChildren(...(q ? store.folderPaths().filter(p => fold(p).includes(q)).slice(0, 60).map(p => h("button", { class: "item", onclick: () => pick(p.split("/")) }, h("span", {}, p.replace(/\//g, "  ›  ")))) : []));
  } });
  results.hidden = true;
  const items = level.map(n => h("button", { class: "item", onclick: () => n.k?.length ? (S.browse = [...here, n.n], render(), window.scrollTo(0, 0)) : pick([...here, n.n]) },
    h("span", {}, n.n), n.k?.length ? svg(I.chev, 20) : h("span", { class: "muted small" }, "wählen")));
  if (here.length) browseBox.append(h("div", { class: "muted small" }, here.join("  ›  ")));
  browseBox.append(items.length ? h("div", { class: "list" }, items) : h("p", { class: "muted" }, tree.length ? "Keine Unterordner." : "Noch keine Ordner geladen. Bitte anmelden."));
  return [
    topbar(here.length ? here[here.length - 1] : "Ordner wählen", backBtn(() => here.length ? (S.browse = here.slice(0, -1), render()) : go("review"), here.length ? here.length > 1 ? here[here.length - 2] : "Bereiche" : "Zurück")),
    h("div", { class: "body" }, search, results, browseBox),
    h("div", { class: "foot" },
      here.length ? h("button", { class: "btn", onclick: () => pick(here) }, "Hier ablegen") : null,
      here.length && here.length < 4 ? h("button", { class: "link", onclick: async () => {
        const nm = await sheet({ title: "Neuer Ordner in „" + here[here.length - 1] + "“", input: true, ok: "Weiter", value: here.length < 3 ? cleanFolder(d.res.absender) : "" });
        const clean = nm && safeName(cleanFolder(nm));
        if (clean) pick([...here, clean]);
      } }, "Neuen Ordner hier anlegen …") : null)];
}

/* ---------- Zusammenfassung ---------- */
const ICON = {
  ok: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  stay: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 12h12"/></svg>',
  bad: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};
function vSummary() {
  const docs = S.docs.filter(d => S.sumIds.includes(d.id)), fails = docs.filter(d => d.status === "fail"), stays = docs.filter(d => d.status === "stay" || d.status === "gone").length;
  const skipped = docs.filter(d => d.status === "dup" && d.doneInfo.skipped).length, open = fails.length + stays + skipped;
  const rows = docs.map(d => {
    const I2 = d.doneInfo, kept = d.status === "stay" || d.status === "gone" || !!(d.status === "dup" && I2.skipped), good = !kept && (d.status === "done" || d.status === "dup");
    const title = d.status === "dup" ? I2.note : d.status === "stay" ? "Bleibt im Eingang" : d.status === "gone" ? "Nicht mehr im Eingang" : d.status === "done" ? I2.pfad.join("  ›  ") : d.res.pfad.join("  ›  ");
    const sub = d.status === "dup" ? [I2.pfad.join("  ›  ") + "  ›  ", webLink(I2) ? h("a", { href: webLink(I2), target: "_blank", rel: "noopener", style: "color:var(--accent)" }, I2.name) : I2.name]
      : d.status === "done" ? I2.name : d.status === "stay" || d.status === "gone" ? d.origName : d.res.name;
    return h("div", { class: "sumrow" },
      h("span", { class: good ? "ico ok" : kept ? "ico" : "ico bad", html: good ? ICON.ok : kept ? ICON.stay : ICON.bad }),
      h("div", { style: "flex:1;min-width:0" }, h("div", { style: "font-weight:650;word-break:break-word" }, title),
        h("div", { class: "small muted", style: "word-break:break-word" }, sub),
        d.status === "done" && I2.note ? h("div", { class: "small muted" }, I2.note) : null,
        d.status === "done" && I2.gemerkt?.length ? h("div", { class: "small muted" }, "Gemerkt: " + I2.gemerkt.join(", ")) : null,
        d.status === "fail" ? h("div", {}, h("div", { class: "small errbox" }, d.err || "Nicht abgelegt."), d.errRaw ? h("details", { class: "small muted" }, h("summary", {}, "Details"), h("pre", { class: "pre" }, d.errRaw)) : null)
          : d.status === "stay" || d.status === "gone" ? h("div", { class: "small muted" }, I2?.note || "Zu unsicher. Die Datei wurde nicht verschoben.") : null),
      d.status === "fail" ? (d.needsLogin && !auth.signedIn()
        ? h("button", { class: "link", onclick: filing.doLogin }, auth.expired() ? "Neu anmelden" : "Anmelden")
        : h("button", { class: "link", onclick: () => filing.putDocs([d]) }, "Nochmal")) : null);
  });
  return [h("div", { class: "top" }),
    h("div", { class: "body" }, h("h2", { style: "margin:0;font-size:26px" }, open ? (open === docs.length && docs.length === 1 ? "Nicht abgelegt" : (docs.length - open) + " von " + docs.length + " abgelegt") : docs.length > 1 ? "Alle abgelegt" : "Abgelegt"),
      h("div", { class: "list sum" }, rows),
      fails.length ? h("div", { class: "muted small" }, "Nicht abgelegte Dokumente bleiben im Stapel.") : null,
      S.dupLimited ? h("div", { class: "muted small" }, "Duplikatprüfung nur im Zielordner (Dateiindex noch nicht fertig).") : null),
    h("div", { class: "foot" }, fails.length ? [h("button", { class: "btn", onclick: () => filing.putDocs(fails) }, "Fehlgeschlagene nochmal versuchen"), h("button", { class: "link", onclick: filing.leaveSummary }, "Später")] : h("button", { class: "btn", onclick: filing.leaveSummary }, "Nächstes Dokument"))];
}

/* ---------- Einstellungen ---------- */
const toggle = (on, title, sub, onclick) => h("button", { class: "switch", role: "switch", "aria-checked": String(on), onclick }, h("span", {}, h("b", {}, title), sub ? h("div", { class: "muted small" }, sub) : null), h("i"));
const section = (title, ...kids) => h("div", { class: "col" }, h("div", { class: "label", style: "margin:0" }, title), ...kids);
function vSettings() {
  const folders = store.folderPaths().length, files = store.data.indexReady ? fi.files(store.data.index).length : 0;
  const on = ls.get("aiOn", false), key = apiKey();
  const keyInput = h("input", { class: "field", type: "password", id: "apiKey", value: key, placeholder: "sk-ant-…", autocomplete: "off", "aria-label": "API-Schlüssel" });
  return [topbar("Einstellungen", backBtn("home", "Fertig")),
    h("div", { class: "body form" },
      section("Microsoft-Konto",
        h("div", { class: auth.expired() ? "note" : "muted" }, auth.signedIn() ? "Angemeldet: " + auth.accountName() : auth.expired() ? "Anmeldung abgelaufen: " + auth.accountName() : "Nicht angemeldet."),
        auth.expired() ? h("button", { class: "btn sec", onclick: filing.doLogin }, "Neu anmelden") : null,
        auth.signedIn() || auth.expired() ? h("button", { class: auth.expired() ? "link" : "btn sec", onclick: async () => { await auth.logout(); S.eingang = null; render(); } }, "Abmelden") : h("button", { class: "btn sec", disabled: !clientId(), onclick: filing.doLogin }, "Bei Microsoft anmelden"),
        h("button", { class: "link", onclick: () => go("setup") }, "Client-ID ändern")),
      section("Ordner",
        h("button", { class: "name", onclick: async () => {
          const v = await sheet({ title: "Dokumentenwurzel in OneDrive", text: "Pfad des Ordners, in dem deine Bereiche und _Eingang liegen.", input: true, value: rootPath(), ok: "Speichern" });
          if (!v || v === rootPath()) return;
          ls.set("rootPath", "/" + v.split("/").filter(Boolean).join("/"));
          store.data.root = null; store.data.index = fi.emptyIndex(); store.data.indexReady = false; store.data.indexError = ""; S.eingang = null; render();
          const { syncAll } = await import("./main.js"); syncAll();
        } }, h("span", {}, rootPath()), svg(I.edit, 20)),
        h("div", { class: "muted small" }, store.data.indexBusy ? "Wird gelesen …" : store.data.indexReady ? `${folders} Ordner, ${files} Dateien. Stand: ${timeLabel(store.data.index.at)}` : (store.data.indexError || "Noch nicht geladen.")),
        h("button", { class: "btn sec", disabled: store.data.indexBusy || !auth.signedIn(), onclick: async () => {
          const run = store.refreshIndex({ full: true }); render();
          try { await run; await intake.loadEingang(); toast("Ordner und Dateiindex aktualisiert"); } catch (e) { toast(filing.errText(e)); }
          if (S.screen === "settings") render();
        } }, "Ordner neu einlesen")),
      section("Regeln",
        h("button", { class: "btn sec", onclick: () => go("rules") }, `Regeln ansehen (${store.data.regeln.absender.length})`)),
      section("KI (freiwillig)",
        toggle(on, "KI verwenden", "Schickt Dokumentbild und erkannten Text an die Claude API. Ohne KI bleibt alles auf dem Gerät und in deinem OneDrive.", () => { ls.set("aiOn", !on); render(); }),
        on ? [h("label", {}, h("div", { class: "label" }, "Claude-API-Schlüssel (bleibt nur auf diesem Gerät)"), keyInput),
          h("button", { class: "btn sec", onclick: () => { const v = keyInput.value.trim(); if (v) ls.set("apiKey", v); else ls.del("apiKey"); toast(v ? "Schlüssel gespeichert" : "Schlüssel entfernt"); render(); } }, "Schlüssel speichern"),
          h("div", { class: "muted small" }, aiEnabled() ? `Geschätzte Kosten diesen Monat: ${costThisMonth().toFixed(costThisMonth() < 0.1 ? 4 : 2).replace(".", ",")} $` : "Ohne Schlüssel bleibt die KI aus.")] : null),
      h("div", { class: "diag" }, "Version " + (window.APP_VERSION || "Entwicklung")))];
}

/* ---------- Regeln ---------- */
function vRules() {
  const list = [...store.data.regeln.absender].sort((a, b) => a.name.localeCompare(b.name, "de"));
  return [topbar("Regeln", backBtn("settings", "Einstellungen")),
    h("div", { class: "body" },
      list.length ? h("div", { class: "list" }, list.map(r => h("button", { class: "item", onclick: () => { S.rule = r.id; go("rule"); } },
        h("span", {}, r.name, h("div", { class: "muted small" }, r.ordner + (r.gelernt ? ` · ${r.gelernt}× bestätigt` : ""))), svg(I.chev, 20))))
        : h("p", { class: "muted" }, "Noch keine Regeln. Sie entstehen beim Ablegen, oder du legst hier welche an.")),
    h("div", { class: "foot" }, h("button", { class: "btn", onclick: () => { S.rule = null; go("rule"); } }, "Neue Regel"))];
}
function vRule() {
  const old = store.data.regeln.absender.find(r => r.id === S.rule) || { name: "", ordner: "", erkennung: { alle: [], eines: [], iban: [], nicht: [] }, standardArt: "Schreiben" };
  const inputs = {};
  const text = (key, label, value, list) => h("label", {}, h("div", { class: "label" }, label), inputs[key] = list
    ? h("textarea", { class: "field", "aria-label": label, spellcheck: "false" }, value)
    : h("input", { class: "field", type: "text", value, "aria-label": label, autocorrect: "off", list: key === "ordner" ? "ordnerliste" : null }));
  const lines = k => inputs[k].value.split("\n").map(s => s.trim()).filter(Boolean);
  const save = () => {
    const name = inputs.name.value.trim(), ordner = inputs.ordner.value.split("/").map(s => s.trim()).filter(Boolean).join("/");
    if (!name || !ordner) return toast("Name und Zielordner werden gebraucht.");
    const R = normalizeRegeln(store.data.regeln), now = Date.now(), id = old.id || ruleId(name);
    const rule = { ...old, id, name, ordner, standardArt: inputs.art.value.trim() || "Schreiben", erkennung: { alle: lines("alle"), eines: lines("eines"), iban: lines("iban"), nicht: lines("nicht") }, geaendert: now };
    R.absender = [...R.absender.filter(r => r.id !== id), rule]; delete R.geloescht[id];
    store.setRegeln(R); toast("Regel gespeichert"); go("rules");
  };
  return [topbar(old.name || "Neue Regel", backBtn("rules", "Regeln")),
    h("div", { class: "body form" },
      text("name", "Absender", old.name), text("ordner", "Zielordner", old.ordner),
      h("datalist", { id: "ordnerliste" }, store.folderPaths().map(p => h("option", { value: p }))),
      text("art", "Übliche Dokumentart", old.standardArt || ""),
      h("div", { class: "muted small" }, "Je Zeile ein Eintrag."),
      text("eines", "Eines davon muss vorkommen", old.erkennung.eines.join("\n"), true),
      text("iban", "IBAN", old.erkennung.iban.join("\n"), true),
      text("alle", "Alle davon müssen vorkommen", old.erkennung.alle.join("\n"), true),
      text("nicht", "Darf nicht vorkommen", old.erkennung.nicht.join("\n"), true)),
    h("div", { class: "foot" }, h("button", { class: "btn", onclick: save }, "Speichern"),
      old.id ? h("button", { class: "link", style: "color:var(--bad)", onclick: async () => {
        if (!await sheet({ title: `Regel „${old.name}“ löschen?`, ok: "Löschen" })) return;
        const R = normalizeRegeln(store.data.regeln);
        R.absender = R.absender.filter(r => r.id !== old.id); R.geloescht[old.id] = Date.now();
        store.setRegeln(R); go("rules");
      } }, "Regel löschen") : null)];
}

/* ---------- Zuschnitt ---------- */
function vCrop() {
  const C = S.crop, pct = (v, m) => (v / m * 100).toFixed(3) + "%";
  const ov = h("div", { html: `<svg viewBox="0 0 ${+C.w} ${+C.h}" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"><polygon stroke-width="3" vector-effect="non-scaling-stroke"/></svg>` });
  const sv = ov.firstChild, poly = sv.firstChild;
  const diagEl = h("div", { class: "diag" }), hint = h("div", { class: "crophint", role: "status" });
  const loupe = h("canvas", { class: "loupe", width: 120, height: 120 }), lx = loupe.getContext("2d");
  const wrap = h("div", { class: "cropwrap", style: `aspect-ratio:${C.w}/${C.h};width:min(100%, calc(66vh * ${C.w / C.h}));margin:0 auto` }, h("img", { src: C.url, alt: "Foto", draggable: "false" }), sv, loupe);
  const hs = C.quad.map((q, i) => {
    const el = h("div", { class: "handle", role: "slider", "aria-label": "Ecke " + (i + 1) }, h("i"));
    el.addEventListener("pointerdown", e => {
      e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add("on"); C.touched = true; setHint(); showLoupe(i, wrap.getBoundingClientRect());
      const move = ev => {
        const r = wrap.getBoundingClientRect();
        C.quad[i] = [Math.min(C.w, Math.max(0, (ev.clientX - r.left) / r.width * C.w)), Math.min(C.h, Math.max(0, (ev.clientY - r.top) / r.height * C.h))];
        upd(); showLoupe(i, r);
      };
      const up = () => { el.classList.remove("on"); loupe.style.display = "none"; el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
      el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    });
    wrap.append(el); return el;
  });
  function upd() {
    poly.setAttribute("points", C.quad.map(q => q.join(",")).join(" "));
    hs.forEach((el, i) => { el.style.left = pct(C.quad[i][0], C.w); el.style.top = pct(C.quad[i][1], C.h); });
  }
  function showLoupe(i, r) {
    const [qx, qy] = C.quad[i], reg = 70, px = qx / C.w * r.width, py = qy / C.h * r.height;
    lx.clearRect(0, 0, 120, 120); lx.drawImage(C.canvas, qx - reg / 2, qy - reg / 2, reg, reg, 0, 0, 120, 120);
    lx.strokeStyle = "#2dd4bf"; lx.lineWidth = 2; lx.beginPath(); lx.moveTo(60, 40); lx.lineTo(60, 80); lx.moveTo(40, 60); lx.lineTo(80, 60); lx.stroke();
    loupe.style.display = "block"; loupe.style.left = Math.min(r.width - 120, Math.max(0, px - 60)) + "px";
    loupe.style.top = (py > 170 ? py - 160 : py + 50) + "px";
  }
  function setDiag() { diagEl.replaceChildren(...(C.assist === "pending" ? [h("span", { class: "mspin" }), " KI sucht die Ränder …"] : [C.diag || ""])); }
  /* Rahmenfarbe und Hinweis: grün = sicher erkannt, gelb = bitte prüfen, nach eigenem Ziehen neutral */
  function setHint() {
    const st = C.touched ? "hand" : C.status === "sicher" ? "ok" : "check";
    wrap.dataset.st = st;
    hint.className = "crophint " + st;
    hint.textContent = st === "ok" ? "Dokument erkannt" : st === "check" ? (C.status === "Rand" ? "Kein Rand erkannt – Ecken bitte prüfen" : "Ecken bitte prüfen") : "";
  }
  C.refresh = () => { upd(); setDiag(); setHint(); };
  upd(); setDiag(); setHint();
  return [topbar("", backBtn(() => intake.closeCrop(), "Verwerfen")),
    h("div", { class: "body" }, h("div", { class: "cropdest" }, intake.cropTarget(C)), h("div", { class: "desc", style: "text-align:center" }, "Ziehe die vier Punkte an die Ecken des Dokuments."), hint, wrap, diagEl),
    h("div", { class: "foot" }, h("button", { class: "btn", onclick: () => intake.applyCrop(false) }, "Übernehmen"),
      h("div", { class: "row2" }, h("button", { class: "btn sec", "aria-label": "Drehen, 90 Grad im Uhrzeigersinn", onclick: e => { e.currentTarget.disabled = true; intake.rotateCrop(); } }, svg(I.rot, 22), "Drehen"),
        C.fromQueue ? null : retakeInput(), h("button", { class: "btn sec", onclick: () => intake.applyCrop(true) }, "Ganzes Foto")))];
}

Object.assign(views, { setup: vSetup, home: vHome, doc: vDoc, page: vPage, busy: vBusy, analyze: vAnalyze, overview: vOverview, review: vReview, pick: vPick, browse: vBrowse, upload: vUpload, summary: vSummary, error: vError, settings: vSettings, rules: vRules, rule: vRule, crop: vCrop });

export function goBack() {
  switch (S.screen) {
    case "review": S.editName = false; go(S.backTo || "home"); break;
    case "browse": if (S.browse.length) { S.browse = S.browse.slice(0, -1); render(); } else go("review"); break;
    case "pick": go(S.pick.back); break;
    case "rule": go("rules"); break;
    case "rules": go("settings"); break;
    case "page": go("doc"); break;
    case "doc": case "settings": case "overview": go("home"); break;
    case "crop": intake.closeCrop(); break;
  }
}
