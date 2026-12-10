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
