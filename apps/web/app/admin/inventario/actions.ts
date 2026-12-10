"use server";

// Movimientos de inventario: la lógica vive en @turkana/core/admin-inventario.
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { applyMovement as aplicar, type MovementInput } from "@turkana/core/admin-inventario";

export async function applyMovement(input: MovementInput): Promise<{ ok: boolean; error?: string }> {
  const staff = await requireStaff();
  const r = await aplicar({ db: createAdminClient(), staffId: staff.id, role: staff.role }, input);
  revalidatePath("/admin/inventario");
  revalidatePath("/pos");
  return r;
}
