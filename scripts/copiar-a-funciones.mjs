// Copia a supabase/functions/_shared los módulos de @turkana/core que usan las
// Edge Functions (Deno no lee el workspace de npm). Correr después de cambiar
// cualquiera de ellos, y volver a desplegar las funciones que los usan:
//   staff-admin       → admin-usuarios
//   attendance-admin  → admin-asistencia, attendance-data, attendance, dates
import { readFileSync, writeFileSync } from "node:fs";

const MODULOS = ["admin-usuarios", "admin-asistencia", "attendance-data", "attendance", "dates"];
const raiz = new URL("..", import.meta.url);

for (const m of MODULOS) {
  const src = readFileSync(new URL(`packages/core/src/${m}.ts`, raiz), "utf8");
  const deno = src
    .replace(/from "@supabase\/supabase-js";/g, 'from "https://esm.sh/@supabase/supabase-js@2";')
    // Deno exige la extensión en los imports relativos.
    .replace(/from "\.\/([\w-]+)";/g, (_, f) => {
      if (!MODULOS.includes(f)) throw new Error(`${m}.ts importa ./${f}, que no se copia`);
      return `from "./${f}.ts";`;
    });
  if (/from "(?!https:|\.\/)[^"]+"/.test(deno)) throw new Error(`${m}.ts trae un import que Deno no resuelve`);
  writeFileSync(
    new URL(`supabase/functions/_shared/${m}.ts`, raiz),
    `// GENERADO por scripts/copiar-a-funciones.mjs desde packages/core/src/${m}.ts.\n// No lo edites aquí.\n` + deno,
  );
}
console.log("copiados:", MODULOS.join(", "));
