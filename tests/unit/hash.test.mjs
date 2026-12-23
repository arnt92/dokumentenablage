import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { QuickXorHash, quickXor, quickXorOfBlob, sha256 } from "../../js/hash.js";

/* Gleicher Zufallsgenerator wie beim Erzeugen der Vektoren */
function data(n, seed) {
  const out = new Uint8Array(n); let x = BigInt(seed);
  for (let i = 0; i < n; i++) { x = (x * 1103515245n + 12345n) % 2147483648n; out[i] = Number((x >> 16n) & 255n); }
  return out;
}
const { vektoren } = JSON.parse(readFileSync(new URL("../quickxor-vectors.json", import.meta.url)));

/* Direkte Umsetzung der Microsoft-Beschreibung als zweite Referenz */
function reference(bytes) {
  const mask = (1n << 160n) - 1n; let s = 0n, shift = 0n;
  for (const b of bytes) { const v = BigInt(b) << shift; s ^= (v & mask) | (v >> 160n); shift = (shift + 11n) % 160n; }
  s ^= BigInt(bytes.length) << 96n;
  const out = Buffer.alloc(20);
  for (let i = 0; i < 20; i++) out[i] = Number((s >> BigInt(8 * i)) & 255n);
  return out.toString("base64");
}

test("QuickXorHash: Testvektoren der Referenzbibliothek", () => {
  assert.ok(vektoren.length > 15);
  for (const [n, seed, expected] of vektoren) assert.equal(quickXor(data(n, seed)), expected, `Länge ${n}`);
});
test("QuickXorHash: stimmt mit direkter Umsetzung überein", () => {
  for (const n of [0, 1, 17, 100, 160, 1000, 3333]) assert.equal(quickXor(data(n, n + 1)), reference(data(n, n + 1)), `Länge ${n}`);
});
test("QuickXorHash: leer ergibt 20 Nullbytes", () => assert.equal(quickXor(new Uint8Array()), "AAAAAAAAAAAAAAAAAAAAAAAAAAA="));
test("QuickXorHash: stückweise = am Stück, auch für Blob", async () => {
  const d = data(5_000_000, 5_000_007), h = new QuickXorHash();
  for (let o = 0; o < d.length; o += 100_003) h.update(d.subarray(o, o + 100_003));
  assert.equal(h.base64(), quickXor(d));
  assert.equal(await quickXorOfBlob(new Blob([d])), quickXor(d));
});
test("SHA-256", async () => assert.equal(await sha256(new Blob(["abc"])), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
