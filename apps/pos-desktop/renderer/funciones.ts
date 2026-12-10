// Llamadas a las Edge Functions de Supabase que guardan lo que no puede bajar a
// esta PC (la llave de servicio): staff-admin, attendance-admin. supabase-js
// manda solo el token de quien entró; la función vuelve a leer su rol en la base.
import { db } from "./supabase";

export async function llamarFuncion<T>(funcion: string, op: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.functions.invoke(funcion, { body: { op, args } });
  if (error) {
    // Un 401/403/500 llega como error con la respuesta adentro: se saca su mensaje.
    let msg = "No se pudo hablar con el servidor";
    try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  const r = data as { ok: boolean; data?: T; error?: string };
  if (!r?.ok) throw new Error(r?.error ?? "No se pudo completar la operación");
  return r.data as T;
}

/** Para las escrituras: un error de red o de permisos vuelve como `{ok:false}`, igual que en la web. */
export async function escribirFuncion<T extends { ok: boolean; error?: string }>(
  funcion: string, op: string, args: Record<string, unknown>,
): Promise<T> {
  try {
    return await llamarFuncion<T>(funcion, op, args);
  } catch (e) {
    return { ok: false, error: (e as Error).message } as T;
  }
}

/**
 * Manda un correo por la Edge Function `notify`, la única con la llave de Resend.
 * Pasa con la sesión del personal; la función vuelve a comprobar que lo sea.
 */
export async function mandarCorreo(template: string, to: string | string[], data: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data: r, error } = await db.functions.invoke("notify", { body: { template, to, data } });
    if (error) {
      let msg = "No se pudo mandar el correo";
      try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* sin cuerpo */ }
      return { ok: false, error: msg };
    }
    const res = r as { ok: boolean; error?: string };
    return res?.ok ? { ok: true } : { ok: false, error: res?.error ?? "No se pudo mandar el correo" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
