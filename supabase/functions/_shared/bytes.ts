// GENERADO por scripts/copiar-a-funciones.mjs desde packages/core/src/bytes.ts.
// No lo edites aquí.
// Bytes ↔ base64 sin Buffer: corre igual en Node (web), en el navegador (caja de
// escritorio) y en Deno (Edge Functions).

/** Un archivo listo para bajar: los bytes en base64 y el nombre con que se guarda. */
export type PdfRes = { ok: boolean; error?: string; fileBase64?: string; fileName?: string };

export function bytesABase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function base64ABytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
