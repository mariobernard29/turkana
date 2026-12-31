"use server";

// Categorías: la lógica vive en @turkana/core/admin-catalogo.
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import * as c from "@turkana/core/admin-catalogo";

async function ctx(): Promise<c.AdminCtx> {
  const staff = await requireStaff();
  return { db: createAdminClient(), staffId: staff.id, role: staff.role };
}

export async function createCategory(input: { name: string; parentId?: string | null }) {
  const r = await c.createCategory(await ctx(), input);
  revalidatePath("/admin/productos");
  return r;
}

export async function updateCategory(input: { id: string; name: string; parentId?: string | null; hiddenOnline?: boolean }) {
  const r = await c.updateCategory(await ctx(), input);
  revalidatePath("/admin/productos");
  revalidatePath("/tienda");
  return r;
}

export async function deleteCategory(id: string) {
  const r = await c.deleteCategory(await ctx(), id);
  revalidatePath("/admin/productos");
  return r;
}
