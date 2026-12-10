// Quién está usando la app: lo necesitan las acciones del admin para anotar
// "quién lo hizo" (created_by) y para decidir qué se le muestra. Lo pone la
// pantalla principal en cuanto conoce el perfil.
import type { AdminCtx } from "@turkana/core/admin-catalogo";
import { db } from "./supabase";

let actual: { id: string; role: string | null } | null = null;

export function ponerPersonal(p: { id: string; role: string | null } | null) {
  actual = p;
}

/** El contexto de las funciones del admin de core: la sesión de quien entró. */
export function ctx(): AdminCtx {
  if (!actual) throw new Error("No hay sesión del personal");
  return { db, staffId: actual.id, role: actual.role };
}
