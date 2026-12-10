// La conexión con la base, con la sesión de la cajera.
//
// supabase-js guarda la sesión a través de este almacén, que no es
// localStorage: va al proceso principal, que la cifra con DPAPI en disco
// (electron/almacen.ts). Así la app abre sin internet con la sesión de ayer.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@turkana/core/database.types";

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error("Falta VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY (copia .env.example a .env).");
}

export const db: SupabaseClient<Database> = createClient<Database>(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    storage: {
      getItem: (k) => window.turkana.sesion.get(k),
      setItem: (k, v) => window.turkana.sesion.set(k, v),
      removeItem: (k) => window.turkana.sesion.remove(k),
    },
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

// La sesión tal como quedó guardada, sin pasar por supabase-js: sirve para
// seguir trabajando sin internet cuando el token ya venció y no se puede
// renovar. Devuelve el id de la cajera, o null.
const CLAVE_SESION = `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`;
export async function sesionGuardada(): Promise<string | null> {
  try {
    const crudo = await window.turkana.sesion.get(CLAVE_SESION);
    const s = crudo ? (JSON.parse(crudo) as { user?: { id?: string }; refresh_token?: string }) : null;
    return s?.refresh_token && s.user?.id ? s.user.id : null;
  } catch {
    return null;
  }
}
