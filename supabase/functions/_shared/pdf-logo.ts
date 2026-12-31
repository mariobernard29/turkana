// GENERADO por scripts/copiar-a-funciones.mjs desde packages/core/src/pdf-logo.ts.
// No lo edites aquí.
// El logo Turkana como PNG, para incrustarlo en los reportes en PDF.
//
// Se arma a partir del mismo mapa de bits que ya se imprime en los tickets
// (lib/logo-raster.ts) en vez de leer `public/turkana-logo.png` en caliente:
// en Vercel el sistema de archivos de la función sólo trae lo que el trazado de
// dependencias alcanzó a ver, y un archivo leído por su ruta no siempre viaja.
// Así el logo va dentro del código y no puede faltar.
//
// El raster viene empaquetado a 1 bit por punto, 64 bytes por renglón, que es
// exactamente el formato de una imagen PNG en escala de grises de 1 bit y 512
// de ancho. Lo único que cambia es el significado del bit: en ESC/POS un 1 es
// un punto negro y en PNG un 1 es blanco, así que se invierte.
//
// Sin node:zlib ni Buffer para que corra también en la caja de escritorio (el
// navegador de Electron). El IDAT va en bloques deflate "guardados" (sin
// comprimir): pdf-lib descomprime el PNG y lo vuelve a comprimir al meterlo en
// el PDF, así que comprimir aquí no ahorraba nada en el archivo final.
import { turkanaLogo } from "./logo-raster.ts";

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const u32 = (n: number) => Uint8Array.from([n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);

function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = concat([Uint8Array.from(type, (ch) => ch.charCodeAt(0)), data]);
  return concat([u32(data.length), body, u32(crc32(body))]);
}

/** zlib con bloques deflate guardados (tipo 0) y su adler32 al final. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [Uint8Array.from([0x78, 0x01])];
  let i = 0;
  do {
    const block = raw.subarray(i, i + 0xffff);
    const last = i + 0xffff >= raw.length ? 1 : 0;
    const len = block.length;
    parts.push(Uint8Array.from([last, len & 0xff, len >>> 8, ~len & 0xff, (~len >>> 8) & 0xff]), block);
    i += 0xffff;
  } while (i < raw.length);
  let a = 1, b = 0;
  for (const x of raw) { a = (a + x) % 65521; b = (b + a) % 65521; }
  parts.push(u32(((b << 16) | a) >>> 0));
  return concat(parts);
}

let cached: Uint8Array | null = null;

/** El wordmark de Turkana en PNG (blanco y negro). Se arma una sola vez. */
export function turkanaLogoPng(): Uint8Array {
  if (cached) return cached;

  const logo = turkanaLogo();
  const width = logo.widthBytes * 8;
  const height = logo.height;

  // Cada renglón del PNG lleva delante su byte de filtro (0 = sin filtro).
  const raw = new Uint8Array(height * (1 + logo.widthBytes));
  for (let y = 0; y < height; y++) {
    const src = y * logo.widthBytes;
    const dst = y * (1 + logo.widthBytes) + 1;
    for (let x = 0; x < logo.widthBytes; x++) raw[dst + x] = ~logo.data[src + x] & 0xff;
  }

  // 1 bit por muestra, escala de grises, deflate, filtrado estándar, sin entrelazado.
  const ihdr = concat([u32(width), u32(height), Uint8Array.from([1, 0, 0, 0, 0])]);

  cached = concat([
    SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlibStored(raw)),
    chunk("IEND", new Uint8Array(0)),
  ]);
  return cached;
}

/** Proporción ancho/alto del logo, para no deformarlo al colocarlo. */
export function turkanaLogoRatio(): number {
  const logo = turkanaLogo();
  return (logo.widthBytes * 8) / logo.height;
}
