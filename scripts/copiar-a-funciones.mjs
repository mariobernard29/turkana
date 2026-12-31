// Copia a supabase/functions/_shared los módulos de @turkana/core que usan las
// Edge Functions (Deno no lee el workspace de npm). Correr después de cambiar
// cualquiera de ellos, y volver a desplegar las funciones que los usan:
//   staff-admin       → admin-usuarios
//   attendance-admin  → admin-asistencia, attendance-data, attendance, dates
//   attendance-cron   → attendance-email, attendance-pdf y lo que arma el PDF
//                       (pdf-doc, pdf-logo, logo-raster, receipt-layout, …)
import { readFileSync, writeFileSync } from "node:fs";

const MODULOS = [
  "admin-usuarios", "admin-asistencia", "attendance-data", "attendance", "dates",
  "attendance-email", "attendance-pdf", "bytes", "pdf-doc", "pdf-logo", "logo-raster",
  "receipt-layout", "payments", "business",
  "piercings", "piercing-content", "piercing-email", "coupon-email",
];
const raiz = new URL("..", import.meta.url);

for (const m of MODULOS) {
  const src = readFileSync(new URL(`packages/core/src/${m}.ts`, raiz), "utf8");
  let deno = src
    .replace(/from "@supabase\/supabase-js";/g, 'from "https://esm.sh/@supabase/supabase-js@2";')
    .replace(/from "pdf-lib";/g, 'from "https://esm.sh/pdf-lib@1.17.1";')
    // Deno exige la extensión en los imports relativos.
    .replace(/from "\.\/([\w-]+)";/g, (_, f) => {
      if (!MODULOS.includes(f)) throw new Error(`${m}.ts importa ./${f}, que no se copia`);
      return `from "./${f}.ts";`;
    });
  if (/from "(?!https:|\.\/)[^"]+"/.test(deno)) throw new Error(`${m}.ts trae un import que Deno no resuelve`);
  // El logo son ~13 KB de base64 casi todo en "A" (puntos en blanco). Las
  // funciones se despliegan copiando el texto, así que las rachas se guardan
  // como *N* y se expanden al cargar: mismo resultado, mucho menos texto.
  if (m === "logo-raster") {
    const antes = deno;
    deno = deno.replace(/const DATA_B64 =\s*"([^"]+)";/, (_, b64) =>
      `const DATA_B64 = (\n  "${b64.replace(/A{8,}/g, (r) => `*${r.length}*`)}"\n).replace(/\\*(\\d+)\\*/g, (_, n) => "A".repeat(Number(n)));`);
    if (deno === antes) throw new Error("logo-raster.ts cambió de forma: revisa la compresión del logo");
  }
  writeFileSync(
    new URL(`supabase/functions/_shared/${m}.ts`, raiz),
    `// GENERADO por scripts/copiar-a-funciones.mjs desde packages/core/src/${m}.ts.\n// No lo edites aquí.\n` + deno,
  );
}
console.log("copiados:", MODULOS.join(", "));
