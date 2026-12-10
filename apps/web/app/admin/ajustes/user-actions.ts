"use server";

// Envolturas de la web sobre @turkana/core/admin-usuarios: aquí sólo se pone la
// sesión (quién hace el cambio), la llave de servicio y el refresco de página.
// La caja de escritorio llega a la misma lógica por la Edge Function
// `staff-admin`.
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import * as us from "@turkana/core/admin-usuarios";

export type StaffUser = us.StaffUser;
export type ArchivedUser = us.ArchivedUser;
export type RolesData = us.RolesData;

async function con<T>(fn: (db: us.AdminDb, actor: us.Actor) => Promise<T>, refrescar = true): Promise<T> {
  const staff = await requireStaff();
  const r = await fn(createAdminClient(), { id: staff.id, role: staff.role });
  if (refrescar && (r as { ok?: boolean }).ok) revalidatePath("/admin/ajustes");
  return r;
}

export async function getStaffDirectory() {
  return con(us.getStaffDirectory, false);
}
export async function createStaffUser(input: Parameters<typeof us.createStaffUser>[2]) {
  return con((db, a) => us.createStaffUser(db, a, input));
}
export async function setEmployeeCode(userId: string, code: string) {
  return con((db, a) => us.setEmployeeCode(db, a, userId, code));
}
export async function setUserRole(userId: string, roleId: string) {
  return con((db, a) => us.setUserRole(db, a, userId, roleId));
}
export async function updateStaffUser(userId: string, input: { fullName?: string; email?: string; password?: string }) {
  return con((db, a) => us.updateStaffUser(db, a, userId, input));
}
export async function toggleUserActive(userId: string, active: boolean) {
  return con((db, a) => us.toggleUserActive(db, a, userId, active));
}
export async function deleteStaffUser(userId: string) {
  return con((db, a) => us.deleteStaffUser(db, a, userId));
}
export async function reactivateStaffUser(userId: string) {
  return con((db, a) => us.reactivateStaffUser(db, a, userId));
}
export async function getRolesData() {
  return con(us.getRolesData, false);
}
export async function toggleRolePermission(roleId: string, permissionId: string, enabled: boolean) {
  return con((db, a) => us.toggleRolePermission(db, a, roleId, permissionId, enabled));
}
