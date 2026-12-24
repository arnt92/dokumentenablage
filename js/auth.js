/* Anmeldung bei Microsoft (persönliches Konto) mit MSAL: Authorization Code + PKCE.
   Desktop: Popup. iPhone und App vom Home-Bildschirm: Weiterleitung. */
import appConfig from "../config.js";

const AUTHORITY = "https://login.microsoftonline.com/consumers";
export const SCOPES = ["Files.ReadWrite", "User.Read", "offline_access"];
export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, "");

let app = null, account = null, verifiedFor = "", expiredFlag = false;
/* Anmeldung abgelaufen (Token-Erneuerung gescheitert): die Oberfläche bietet „Neu anmelden“ an */
function setExpired(v) { if (expiredFlag === v) return; expiredFlag = v; try { dispatchEvent(new Event("da-auth")); } catch {} }

/* Kontosperre: Nur Konten, deren Kennung (SHA-256 von "dokumentenablage:" + Graph-/me-id) in
   config.js unter allowedAccounts steht, dürfen die App benutzen. Leere Liste = keine Sperre. */
export class NotAllowed extends Error { constructor() { super("Kein Zugriff: Diese App ist nur für ihren Besitzer freigegeben."); this.code = "forbidden"; } }
const allowed = () => (Array.isArray(appConfig.allowedAccounts) ? appConfig.allowedAccounts : []).map(x => String(x).toLowerCase());
async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const okKey = () => "da_owner_ok_" + (account?.homeAccountId || "");
async function verifyOwner() {
  if (!allowed().length || !account) return;
  if (verifiedFor === account.homeAccountId) return;
  if (!navigator.onLine && localStorage.getItem(okKey()) === "1") return;   // offline: früher schon geprüft
  const token = (await app.acquireTokenSilent({ scopes: SCOPES, account })).accessToken;
  const res = await fetch("https://graph.microsoft.com/v1.0/me?$select=id", { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
  if (!res.ok) throw Object.assign(new Error("Konto konnte nicht geprüft werden."), { code: res.status === 401 ? "auth" : "network" });
  const me = await res.json();
  const h = await sha256hex("dokumentenablage:" + String(me.id || "").toLowerCase());
  if (!allowed().includes(h)) {
    localStorage.removeItem(okKey());
    try { await app.clearCache({ account }); } catch {}
    account = null; verifiedFor = "";
    throw new NotAllowed();
  }
  verifiedFor = account.homeAccountId; localStorage.setItem(okKey(), "1");
}

export const isMobile = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches ||
  /iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export async function initAuth(clientId) {
  app = null; account = null; expiredFlag = false;
  if (!clientId) return null;
  const inst = new window.msal.PublicClientApplication({
    auth: { clientId, authority: AUTHORITY, redirectUri: redirectUri(), postLogoutRedirectUri: redirectUri(), navigateToLoginRequestUrl: false },
    cache: { cacheLocation: "localStorage" },
    system: { iframeHashTimeout: 8000, loadFrameTimeout: 8000 }
  });
  await inst.initialize();
  app = inst;
  let result = null, error = null;
  try { result = await inst.handleRedirectPromise(); } catch (e) { error = e; }
  account = (result && result.account) || inst.getActiveAccount() || inst.getAllAccounts()[0] || null;
  if (account) inst.setActiveAccount(account);
  if (error) throw error;
  if (account) { try { await verifyOwner(); } catch (e) { if (e.code === "forbidden") throw e; } }
  return account;
}
export const signedIn = () => !!account && !expiredFlag;
export const expired = () => !!account && expiredFlag;
export const accountName = () => (account && (account.username || account.name)) || "";

export async function login() {
  if (!app) throw new Error("Keine Client-ID eingetragen.");
  const req = { scopes: SCOPES, prompt: account ? undefined : "select_account", loginHint: account ? account.username : undefined };
  if (isMobile()) { await app.loginRedirect(req); return false; }
  try {
    const r = await app.loginPopup(req);
    account = r.account; app.setActiveAccount(account);
    await verifyOwner();
    setExpired(false);
    return true;
  } catch (e) {
    if (e && (e.errorCode === "popup_window_error" || e.errorCode === "empty_window_error")) { await app.loginRedirect(req); return false; }
    throw e;
  }
}
export async function logout() {
  if (!app || !account) return;
  await app.clearCache({ account });
  account = null; verifiedFor = ""; setExpired(false);
}
export class AuthNeeded extends Error { constructor() { super("Bitte bei Microsoft anmelden."); this.code = "auth"; } }
export async function getToken(forceRefresh) {
  if (!app || !account) throw new AuthNeeded();
  if (allowed().length && verifiedFor !== account.homeAccountId) {
    try { await verifyOwner(); }
    catch (e) { if (e.code === "forbidden") throw e; if (e.code === "network" || !navigator.onLine) throw Object.assign(new Error("Keine Verbindung."), { code: "network" }); setExpired(true); throw new AuthNeeded(); }
  }
  try { const t = (await app.acquireTokenSilent({ scopes: SCOPES, account, forceRefresh: !!forceRefresh })).accessToken; setExpired(false); return t; }
  catch (e) {
    if (!navigator.onLine || (e && /network|post_request_failed|no_network/i.test(e.errorCode || ""))) throw Object.assign(new Error("Keine Verbindung."), { code: "network" });
    setExpired(true);
    throw new AuthNeeded();
  }
}
