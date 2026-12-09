// Quién llama: la comprobación que va ANTES de tocar la llave de servicio.
//
// Las seis funciones de este directorio usan `service_role`, que se salta la
// RLS. Lo que las hace seguras no es la RLS, entonces, sino esta puerta. Si se
// equivoca, no hay una segunda línea de defensa.
//
// CÓMO SE COMPRUEBA, Y POR QUÉ ASÍ
// Con `verify_jwt = true` la plataforma ya validó la FIRMA del token antes de
// que el código corra, así que leer su contenido sin volver a verificarlo es
// seguro. Pero del contenido sólo se cree el `sub` (de quién es el token); el
// claim `user_role` que mete `custom_access_token_hook` NO se usa para decidir,
// porque se escribió al iniciar sesión y puede tener horas de viejo: alguien a
// quien se le quitó el acceso en la mañana seguiría trayéndolo en la tarde. El
// rol se vuelve a leer de la base en cada llamada.
//
// `authenticated` NO significa personal: cada clienta de Rewards entra con Auth
// y también es `authenticated`. Por eso no alcanza con que el token sea válido.
import { adminClient } from "./db.ts";

// Los mismos seis de `is_staff()` en la base (0011). Si cambia allá, cambia acá.
const ROLES_DE_PERSONAL = [
  "super_admin", "admin", "gerente", "cajero", "inventarios", "atencion",
] as const;

export type Staff = {
  id: string;
  fullName: string;
  role: string;
  permissions: string[];
};

/** El `sub` de un JWT que la plataforma ya validó. */
function subDelToken(req: Request): string | null {
  const header = req.headers.get("Authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  const partes = token.split(".");
  if (partes.length !== 3) return null;
  try {
    // base64url → base64, y relleno manual: atob no lo pone.
    const b64 = partes[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(b64 + "=".repeat((4 - b64.length % 4) % 4)));
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

/**
 * El personal que llama, o null. Lee el rol y los permisos de la base, no del
 * token. Devuelve null también para una cuenta desactivada o borrada.
 */
export async function quienLlama(req: Request): Promise<Staff | null> {
  const sub = subDelToken(req);
  if (!sub) return null;

  const db = adminClient();
  const { data } = await db
    .from("profiles")
    .select("id, full_name, is_active, deleted_at, roles(key, role_permissions(permissions(key)))")
    .eq("id", sub)
    .maybeSingle();

  const p = data as {
    id: string;
    full_name: string;
    is_active: boolean;
    deleted_at: string | null;
    roles: { key: string; role_permissions: { permissions: { key: string } | null }[] } | null;
  } | null;

  if (!p || !p.is_active || p.deleted_at) return null;

  const role = p.roles?.key;
  if (!role || !ROLES_DE_PERSONAL.includes(role as typeof ROLES_DE_PERSONAL[number])) return null;

  const permissions = (p.roles?.role_permissions ?? [])
    .map((rp) => rp.permissions?.key)
    .filter((k): k is string => !!k);

  return { id: p.id, fullName: p.full_name, role, permissions };
}

/**
 * ¿Tiene este permiso? Igual que `has_permission()` en la base: el super admin
 * pasa siempre, sin que haya que irle marcando permisos uno por uno.
 */
export function puede(staff: Staff, permiso: string): boolean {
  return staff.role === "super_admin" || staff.permissions.includes(permiso);
}

/**
 * ¿Llama otro servidor con la llave de servicio, y no una persona?
 *
 * Hace falta porque el webhook de Stripe se queda en Vercel (es una llamada por
 * venta en línea, no vale la pena moverlo) y necesita mandar correos sin que
 * haya ninguna cajera de por medio.
 *
 * No se compara contra el secreto: la llave de servicio ES un JWT, y con
 * `verify_jwt = true` la plataforma ya verificó su firma antes de que esto
 * corra. Basta con leer el rol que trae.
 */
export function esServiceRole(req: Request): boolean {
  const header = req.headers.get("Authorization") ?? "";
  const partes = header.replace(/^Bearer\s+/i, "").trim().split(".");
  if (partes.length !== 3) return false;
  try {
    const b64 = partes[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(b64 + "=".repeat((4 - b64.length % 4) % 4)));
    return payload.role === "service_role";
  } catch {
    return false;
  }
}
