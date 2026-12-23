/* Optional: Client-ID der Microsoft-App-Registrierung vorbelegen (kein Geheimnis).
   Leer lassen, dann fragt die App beim ersten Start danach. */
/* allowedAccounts: Kontosperre. SHA-256 von "dokumentenablage:" + Microsoft-Graph-/me-id (Kleinbuchstaben).
   Nur diese Konten dürfen die App benutzen; leere Liste = jedes Microsoft-Konto. */
export default {
  clientId: "27c4222f-2989-4f4b-806a-65481204d0f4",
  allowedAccounts: ["3aac0e1c863d7728640ef498cbc06742734280ec18d3295eaaf4d9944d278f18"]
};
