/* Anmeldung bei Microsoft (persönliches Konto) mit MSAL: Authorization Code + PKCE.
   Desktop: Popup. iPhone und App vom Home-Bildschirm: Weiterleitung. */
const AUTHORITY = "https://login.microsoftonline.com/consumers";
export const SCOPES = ["Files.ReadWrite", "User.Read", "offline_access"];
export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, "");

let app = null, account = null;

export const isMobile = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches ||
  /iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export async function initAuth(clientId) {
  app = null; account = null;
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
  return account;
}
export const signedIn = () => !!account;
export const accountName = () => (account && (account.username || account.name)) || "";

export async function login() {
  if (!app) throw new Error("Keine Client-ID eingetragen.");
  const req = { scopes: SCOPES, prompt: account ? undefined : "select_account", loginHint: account ? account.username : undefined };
  if (isMobile()) { await app.loginRedirect(req); return false; }
  try {
    const r = await app.loginPopup(req);
    account = r.account; app.setActiveAccount(account);
    return true;
  } catch (e) {
    if (e && (e.errorCode === "popup_window_error" || e.errorCode === "empty_window_error")) { await app.loginRedirect(req); return false; }
    throw e;
  }
}
export async function logout() {
  if (!app || !account) return;
  await app.clearCache({ account });
  account = null;
}
export class AuthNeeded extends Error { constructor() { super("Bitte bei Microsoft anmelden."); this.code = "auth"; } }
export async function getToken(forceRefresh) {
  if (!app || !account) throw new AuthNeeded();
  try { return (await app.acquireTokenSilent({ scopes: SCOPES, account, forceRefresh: !!forceRefresh })).accessToken; }
  catch (e) {
    if (!navigator.onLine || (e && /network|post_request_failed|no_network/i.test(e.errorCode || ""))) throw Object.assign(new Error("Keine Verbindung."), { code: "network" });
    throw new AuthNeeded();
  }
}
