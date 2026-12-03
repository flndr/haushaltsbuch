// SHA-256 der Originaldatei, im Browser vor dem Neu-Kodieren des Fotos gerechnet (Duplikate Stufe 1
// bleibt so mit den gespeicherten Hashes verträglich). `crypto.subtle` gibt es nur in einem sicheren
// Kontext (https oder localhost); die App läuft im Heimnetz aber über http (z. B. Tailscale). Deshalb
// rechnet ohne `crypto.subtle` die erprobte Bibliothek js-sha256 (MIT, keine weiteren Abhängigkeiten).
import { sha256 as jsSha256 } from 'js-sha256'

/** SHA-256 als 64 Kleinbuchstaben-Hex-Zeichen (so steht er in `photos.file_sha256`). */
export function sha256Hex(data: Uint8Array): string {
  return jsSha256(data)
}

export function toHex(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += b.toString(16).padStart(2, '0')
  return s
}

/**
 * Wie `sha256Hex`, aber mit `crypto.subtle`, wenn es das gibt (sicherer Kontext) – sonst js-sha256.
 * Beide liefern dasselbe Ergebnis.
 */
export async function sha256HexAsync(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    try {
      return toHex(new Uint8Array(await subtle.digest('SHA-256', data)))
    } catch {
      // weiter mit js-sha256
    }
  }
  return sha256Hex(data)
}
