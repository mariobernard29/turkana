// Cliente con la llave de servicio, para usar SÓLO dentro de Edge Functions.
//
// Es la única pieza del sistema que seguirá teniendo `service_role` después de
// la separación: la PC del mostrador nunca la verá. Salta la RLS, así que cada
// función que lo use tiene que haber comprobado ANTES quién llama
// (ver `staff.ts`).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export function adminClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

/**
 * Cliente anónimo, para pedirle a Auth que valide una contraseña.
 *
 * Toma la llave publicable si existe y si no la anónima de siempre: los
 * proyectos nuevos de Supabase ya no inyectan SUPABASE_ANON_KEY, y sin esto
 * `createClient` reventaría con un mensaje que no dice nada.
 */
export function anonClient() {
  const key = Deno.env.get("SUPABASE_ANON_KEY")
    ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")
    ?? "";
  if (!key) throw new Error("sin llave anónima en el entorno");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
