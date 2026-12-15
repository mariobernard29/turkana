// Pareja de app/admin/ajustes/user-actions.ts. Todo esto necesita la llave de
// servicio, así que va a la Edge Function `staff-admin`, que comprueba en la base
// que quien llama sea administrador y corre la misma lógica que la web
// (@turkana/core/admin-usuarios).
import type { ArchivedUser, RolesData, StaffUser } from "@turkana/core/admin-usuarios";
import { escribirFuncion, llamarFuncion } from "../../../funciones";

export type { ArchivedUser, RolesData, StaffUser };
type Res = { ok: boolean; error?: string; message?: string };

const op = <T,>(nombre: string, args: Record<string, unknown> = {}) => llamarFuncion<T>("staff-admin", nombre, args);
const escribir = <T extends Res>(nombre: string, args: Record<string, unknown>) => escribirFuncion<T>("staff-admin", nombre, args);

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
