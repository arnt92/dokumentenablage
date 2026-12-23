/* Einstellungen dieses Geräts (localStorage). */
import appConfig from "../config.js";

export const ls = {
  get(k, d) { try { const v = localStorage.getItem("da_" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("da_" + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem("da_" + k); } catch {} }
};
export const clientId = () => ls.get("clientId", "") || appConfig.clientId || "";
export const rootPath = () => ls.get("rootPath", "/00_Dokumente_");
export const apiKey = () => ls.get("apiKey", "");
export const aiEnabled = () => ls.get("aiOn", false) && !!apiKey();
export const month = (d = new Date()) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
export function addCost(usd) { const c = ls.get("cost", {}); c[month()] = (c[month()] || 0) + usd; ls.set("cost", c); }
export const costThisMonth = () => ls.get("cost", {})[month()] || 0;
