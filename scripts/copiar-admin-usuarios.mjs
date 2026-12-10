// Copia packages/core/src/admin-usuarios.ts a las Edge Functions (Deno no lee
// el workspace de npm). Correr después de cambiar ese archivo, y redesplegar
// `staff-admin`.
import { readFileSync, writeFileSync } from "node:fs";

const raiz = new URL("..", import.meta.url);
const src = readFileSync(new URL("packages/core/src/admin-usuarios.ts", raiz), "utf8");
const deno = src.replace(
  'from "@supabase/supabase-js";',
  'from "https://esm.sh/@supabase/supabase-js@2";',
);
if (deno === src) throw new Error("No encontré el import de supabase-js");
writeFileSync(
  new URL("supabase/functions/_shared/admin-usuarios.ts", raiz),
  "// GENERADO por scripts/copiar-admin-usuarios.mjs desde packages/core/src/admin-usuarios.ts.\n// No lo edites aquí.\n" + deno,
);
console.log("copiado");
