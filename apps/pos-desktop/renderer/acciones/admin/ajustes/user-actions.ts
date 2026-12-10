// Pareja de app/admin/ajustes/user-actions.ts. Todo esto necesita la llave de
// servicio, así que va a la Edge Function `staff-admin`, que comprueba en la base
// que quien llama sea administrador y corre la misma lógica que la web
// (@turkana/core/admin-usuarios).
import type { ArchivedUser, RolesData, StaffUser } from "@turkana/core/admin-usuarios";
import { db } from "../../../supabase";

export type { ArchivedUser, RolesData, StaffUser };
type Res = { ok: boolean; error?: string; message?: string };

async function op<T>(nombre: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.functions.invoke("staff-admin", { body: { op: nombre, args } });
  if (error) {
    // Un 401/403 llega como error con la respuesta adentro: se saca su mensaje.
    let msg = "No se pudo hablar con el servidor";
    try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  const r = data as { ok: boolean; data?: T; error?: string };
  if (!r?.ok) throw new Error(r?.error ?? "No se pudo completar la operación");
  return r.data as T;
}

/** Para las escrituras: un error de red o de permisos vuelve como `{ok:false}`, igual que en la web. */
async function escribir<T extends Res>(nombre: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await op<T>(nombre, args);
  } catch (e) {
    return { ok: false, error: (e as Error).message } as T;
  }
}

export const getStaffDirectory = () => op<{ active: StaffUser[]; archived: ArchivedUser[] }>("directory");
export const getRolesData = () => op<RolesData>("roles");

export const createStaffUser = (input: { email: string; password: string; fullName: string; roleId: string; employeeCode?: string }) =>
  escribir<Res & { employeeCode?: string }>("create", input);
export const setEmployeeCode = (userId: string, code: string) =>
  escribir<Res & { employeeCode?: string }>("set_code", { userId, code });
export const setUserRole = (userId: string, roleId: string) => escribir<Res>("set_role", { userId, roleId });
export const updateStaffUser = (userId: string, input: { fullName?: string; email?: string; password?: string }) =>
  escribir<Res>("update", { userId, ...input });
export const toggleUserActive = (userId: string, active: boolean) => escribir<Res>("set_active", { userId, active });
export const deleteStaffUser = (userId: string) => escribir<Res & { archived?: boolean }>("delete", { userId });
export const reactivateStaffUser = (userId: string) =>
  escribir<Res & { employeeCode?: string }>("reactivate", { userId });
export const toggleRolePermission = (roleId: string, permissionId: string, enabled: boolean) =>
  escribir<Res>("toggle_permission", { roleId, permissionId, enabled });
