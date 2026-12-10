"use server";

// Alta masiva del catálogo por Excel: la lógica vive en @turkana/core/admin-excel
// (la comparte la caja de escritorio). Aquí sólo se pone la llave de servicio y
// quién la llama.
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import * as xl from "@turkana/core/admin-excel";
import type { ImportSummary, ParsedProduct, ParseResult } from "@turkana/core/admin-excel";

export type { ImportSummary, ParsedProduct, ParseResult };

async function ctx() {
  const staff = await requireStaff();
  return { db: createAdminClient(), staffId: staff.id, role: staff.role, fullName: staff.fullName };
}

export async function exportProductsExcel() {
  return xl.exportProductsExcel(await ctx());
}

export async function parseProductsExcel(fileBase64: string): Promise<ParseResult> {
  return xl.parseProductsExcel(await ctx(), fileBase64);
}

export async function importProductsChunk(productos: ParsedProduct[]) {
  return xl.importProductsChunk(await ctx(), productos);
}

export async function logProductsImport(resumen: ImportSummary, filas: number): Promise<void> {
  await xl.logProductsImport(await ctx(), resumen, filas);
  revalidatePath("/admin/productos");
  revalidatePath("/admin/inventario");
}
