// El rol que trae el token de la sesión (claim `user_role`).
//
// Lo pone el Auth Hook `custom_access_token_hook` (0011), que se registra en el
// panel de Supabase y no en las migraciones (supabase/README.md). Cuando está
// activo, el claim SIEMPRE viene: el rol del perfil, o "customer". Si falta, el
// hook está apagado, `is_staff()` da falso y toda consulta del personal regresa
// cero filas SIN error: la caja se vería vacía, no "sin permiso". Por eso las
// cajas lo revisan al entrar y lo dicen con todas sus letras.

/** El claim `user_role` del token, o null si no viene (hook apagado) o el token no se lee. */
export function rolDelToken(accessToken: string | null | undefined): string | null {
  try {
    const parte = accessToken?.split(".")[1];
    if (!parte) return null;
    const b64 = parte.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(parte.length / 4) * 4, "=");
    const json = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const rol = (JSON.parse(json) as { user_role?: unknown }).user_role;
    return typeof rol === "string" && rol ? rol : null;
  } catch {
    return null;
  }
}

export const AVISO_SIN_ROL =
  "La sesión no trae el rol del personal (user_role). Casi seguro el Auth Hook de Supabase " +
  "(custom_access_token_hook) está apagado: sin él la caja se vería vacía. Hay que activarlo en " +
  "Supabase → Authentication → Hooks (ver supabase/README.md) y volver a entrar.";
