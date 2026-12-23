/* QuickXorHash (der Prüfsummen-Algorithmus von OneDrive) und SHA-256.
   160-Bit-Zustand, jedes Byte wird um 11 Bit weiter rotiert hineingeXORt, am Ende kommt die Länge dazu.
   Da sich die Bitposition alle 160 Bytes wiederholt, reicht es, erst je Position zu sammeln. */
export class QuickXorHash {
  constructor() { this.acc = new Uint8Array(160); this.length = 0; }
  update(bytes) {
    const a = this.acc; let k = this.length % 160;
    for (let i = 0; i < bytes.length; i++) { a[k] ^= bytes[i]; if (++k === 160) k = 0; }
    this.length += bytes.length;
    return this;
  }
  digest() {
    const out = new Uint8Array(20);
    for (let k = 0; k < 160; k++) {
      const bit = (k * 11) % 160, i = bit >> 3, off = bit & 7, v = this.acc[k] << off;
      out[i] ^= v & 255;
      out[(i + 1) % 20] ^= v >> 8;
    }
    let len = this.length;
    for (let i = 0; i < 8; i++) { out[12 + i] ^= len % 256; len = Math.floor(len / 256); }
    return out;
  }
  base64() { return btoa(String.fromCharCode(...this.digest())); }
}
export const quickXor = bytes => new QuickXorHash().update(bytes).base64();

export async function quickXorOfBlob(blob) {
  const h = new QuickXorHash(), step = 4 * 1024 * 1024;
  for (let o = 0; o < blob.size; o += step) h.update(new Uint8Array(await blob.slice(o, o + step).arrayBuffer()));
  return h.base64();
}
export async function sha256(blob) {
  const d = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, "0")).join("");
}
