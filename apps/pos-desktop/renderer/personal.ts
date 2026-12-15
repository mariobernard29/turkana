// Quién está usando la app: lo necesitan las acciones del admin para anotar
// "quién lo hizo" (created_by), para decidir qué se le muestra y para firmar la
// página de prueba de la impresora. Lo pone la pantalla principal en cuanto
// conoce el perfil.
import type { AdminCtx } from "@turkana/core/admin-catalogo";
import { db } from "./supabase";

type Personal = { id: string; role: string | null; nombre?: string };
let actual: Personal | null = null;

export function ponerPersonal(p: Personal | null) {
  actual = p;
}

/** El contexto de las funciones del admin de core: la sesión de quien entró. */
export function ctx(): AdminCtx {
  if (!actual) throw new Error("No hay sesión del personal");
  return { db, staffId: actual.id, role: actual.role, fullName: actual.nombre };
}
