"use server";

// El catálogo: la lógica vive en @turkana/core/admin-catalogo (la comparte la
// caja de escritorio). Aquí sólo se valida la sesión, se usa la llave de
// servicio y se refrescan las páginas.
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import * as c from "@turkana/core/admin-catalogo";

export type { VariantInput, ImageInput, ProductInput } from "@turkana/core/admin-catalogo";

async function ctx(): Promise<c.AdminCtx> {
  const staff = await requireStaff();
  return { db: createAdminClient(), staffId: staff.id, role: staff.role };
}

export async function saveProduct(input: c.ProductInput) {
  const r = await c.saveProduct(await ctx(), input);
  revalidatePath("/admin/productos");
  if (r.id) revalidatePath(`/admin/productos/${r.id}`);
  return r;
}

export async function deleteProduct(id: string) {
  const r = await c.deleteProduct(await ctx(), id);
  revalidatePath("/admin/productos");
  return r;
}

export async function setProductStatus(id: string, status: "active" | "archived" | "draft") {
  const r = await c.setProductStatus(await ctx(), id, status);
  revalidatePath("/admin/productos");
  return r;
}

export async function deleteProductImage(imageId: string, storagePath: string) {
  return c.deleteProductImage(await ctx(), imageId, storagePath);
}

export async function setProductOnline(id: string, visible: boolean) {
  const r = await c.setProductOnline(await ctx(), id, visible);
  revalidatePath("/admin/productos");
  revalidatePath("/tienda");
  revalidatePath("/");
  return r;
}
