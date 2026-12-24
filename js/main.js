/* Start der App. */
import { S, render, go, h, svg, I, toast } from "./ui.js";
import "./views.js";
import { goBack } from "./views.js";
import * as intake from "./intake.js";
import * as filing from "./filing.js";
import * as store from "./store.js";
import * as auth from "./auth.js";
import { ls, clientId } from "./settings.js";
import { restore, unpersist, onSaveState, unsaved, saveText } from "./stack.js";

const refreshView = () => { if (["home", "settings", "rules"].includes(S.screen) && document.activeElement?.tagName !== "INPUT") render(); };

/* Regeln, Eingang und Index mit OneDrive abgleichen */
export async function syncAll() {
  if (!auth.signedIn() || !navigator.onLine) return refreshView();
  await Promise.allSettled([
    store.syncRegeln().then(refreshView),
    intake.loadEingang(),
    store.refreshIndex().then(refreshView, refreshView)
  ]);
}

const dropOK = () => ["home", "doc", "overview"].includes(S.screen) && !document.querySelector(".overlay");
const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
function initInput() {
  const ov = h("div", { class: "dropov" }, h("div", {}, svg(I.up, 56), h("h2", {}, "Dateien hier ablegen"), h("p", {}, "Bilder und PDF")));
  document.body.append(ov); let depth = 0;
  addEventListener("dragenter", e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; if (dropOK()) ov.classList.add("on"); });
  addEventListener("dragover", e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = dropOK() ? "copy" : "none"; });
  addEventListener("dragleave", e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) ov.classList.remove("on"); });
  addEventListener("drop", e => {
    if (!hasFiles(e)) return; e.preventDefault(); depth = 0; ov.classList.remove("on");
    const fs = Array.from(e.dataTransfer.files || []);
    if (!fs.length) return;
    if (!dropOK()) { toast("Bitte kurz warten, bis die App fertig ist."); return; }
    intake.handleFiles(fs);
  });
  addEventListener("paste", e => {
    const fs = Array.from(e.clipboardData?.files || []).filter(f => intake.fileKind(f));
    if (!fs.length) return;
    e.preventDefault();
    if (!dropOK()) { toast("Bitte kurz warten, bis die App fertig ist."); return; }
    fs.forEach((f, i) => { if (!f.name || /^image\.\w+$/i.test(f.name)) fs[i] = new File([f], "Eingefügt-" + (i + 1) + "." + ((f.type.split("/")[1] || "png").replace("jpeg", "jpg")), { type: f.type }); });
    intake.handleFiles(fs);
  });
  addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target, tag = t?.tagName;
    if (e.key === "Escape") {
      const ovl = document.querySelectorAll(".overlay"); if (ovl.length) { ovl[ovl.length - 1]._close?.(null); e.preventDefault(); return; }
      if (tag === "INPUT" || tag === "TEXTAREA") { t.blur(); return; }
      goBack(); return;
    }
    if ((e.key === "Enter" || e.key === " ") && tag === "LABEL" && t.classList.contains("btn")) { e.preventDefault(); t.querySelector("input")?.click(); return; }
    if (e.key === "Enter") {
      if (["BUTTON", "A", "INPUT", "LABEL", "TEXTAREA", "SELECT"].includes(tag) || document.querySelector(".overlay")) return;
      if (S.screen === "review") { e.preventDefault(); const d = S.docs[S.ri]; d.res.ok = true; if (S.docs.length === 1) filing.putDocs(S.docs); else go("overview"); }
      else if (S.screen === "overview") { e.preventDefault(); filing.putDocs(S.docs); }
      else if (S.screen === "home" && S.docs.length) { e.preventDefault(); intake.analyzeAll(); }
      else if (S.screen === "crop") { e.preventDefault(); intake.applyCrop(false); }
      else if (S.screen === "summary") { e.preventDefault(); filing.leaveSummary(); }
    }
  });
}

/* ---------- Service Worker: App ohne Netz, Hinweis bei neuer Version ---------- */
async function initWorker() {
  if (!("serviceWorker" in navigator)) return;
  let asked = false;
  const offer = sw => {
    if (document.getElementById("update")) return;
    document.body.append(h("div", { id: "update", class: "banner" }, h("span", {}, "Neue Version verfügbar"), h("button", { onclick: () => { asked = true; sw.postMessage("skipWaiting"); } }, "Neu laden")));
  };
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (asked) location.reload(); });
  try {
    const reg = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const sw = reg.installing;
      sw?.addEventListener("statechange", () => { if (sw.state === "installed" && navigator.serviceWorker.controller) offer(sw); });
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && navigator.onLine) reg.update().catch(() => {}); });
    const channel = new MessageChannel();
    channel.port1.onmessage = e => { window.APP_VERSION = e.data; };
    (await navigator.serviceWorker.ready).active?.postMessage("version", [channel.port2]);
  } catch (e) { console.warn("Service Worker", e); }
}

/* Nach der Anmeldung per Weiterleitung: zurück zur Zusammenfassung, dort direkt „Nochmal“ */
function resumeAfterLogin() {
  let r = null;
  try { r = JSON.parse(sessionStorage.getItem("da_resume") || "null"); sessionStorage.removeItem("da_resume"); } catch {}
  if (!r || r.screen !== "summary" || !auth.signedIn()) return;
  const ids = (r.ids || []).filter(id => S.docs.some(d => d.id === id));
  if (!ids.length || S.screen !== "home") return;
  S.sumIds = ids; go("summary");
}
/* Stapel konnte nicht auf dem Gerät gespeichert werden: deutlich warnen */
function initSaveWarning() {
  onSaveState((ok, err) => {
    const shown = ["home", "doc"].includes(S.screen);   // dort steht die Warnung oben als Banner
    if (!ok && !shown) toast(saveText(err), null, 8000);
    if (shown && !document.querySelector(".overlay")) render();
  });
  addEventListener("beforeunload", e => { if (unsaved.size) { e.preventDefault(); e.returnValue = ""; } });
}

(async function boot() {
  /* Antwortseite der Anmeldung im Popup oder im versteckten Rahmen: MSAL im Hauptfenster liest die Adresse aus. */
  if (/[#&](code|error)=/.test(location.hash) && (window.parent !== window || window.name.startsWith("msal.") || (window.opener && window.opener !== window))) return;
  initWorker();
  initInput();
  initSaveWarning();
  addEventListener("da-auth", refreshView);
  S.recent = ls.get("recent", []);
  store.loadLocalRegeln();
  await store.loadLocalIndex();
  S.docs = await restore();
  S.docs.filter(d => filing.FINISHED.includes(d.status)).forEach(d => { unpersist(d); });   // schon erledigt
  S.docs = S.docs.filter(d => !filing.FINISHED.includes(d.status));
  S.screen = !clientId() && !ls.get("setupSeen") ? "setup" : "home";
  render();
  try { navigator.storage?.persist?.(); } catch {}
  if (clientId()) {
    try { await auth.initAuth(clientId()); }
    catch (e) { S.authError = e && e.code === "forbidden" ? e.message : "Anmeldung nicht geklappt: " + String(e.errorCode || e.message || e).slice(0, 120); }
    resumeAfterLogin();
    if (S.screen === "home") render();
  }
  syncAll();
  addEventListener("online", () => { refreshView(); syncAll(); });
  addEventListener("offline", refreshView);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !S.docs.length) intake.loadEingang(); });
})();
