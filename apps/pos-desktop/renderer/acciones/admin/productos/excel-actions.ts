// Pareja de app/admin/productos/excel-actions.ts para la caja de escritorio:
// la misma lógica de core, con la sesión de quien entró (la RLS pide
// inventario.ajustar para escribir el catálogo). ExcelJS corre aquí en su
// versión de navegador.
import * as xl from "@turkana/core/admin-excel";
import type { ImportSummary, ParsedProduct, ParseResult } from "@turkana/core/admin-excel";
import { ctx } from "../../../personal";

export type { ImportSummary, ParsedProduct, ParseResult };

export async function exportProductsExcel() {
  return xl.exportProductsExcel(ctx());
}
export async function parseProductsExcel(fileBase64: string): Promise<ParseResult> {
  return xl.parseProductsExcel(ctx(), fileBase64);
}
export async function importProductsChunk(productos: ParsedProduct[]) {
  return xl.importProductsChunk(ctx(), productos);
}
export async function logProductsImport(resumen: ImportSummary, filas: number): Promise<void> {
  // La bitácora la escribe sólo el servidor; desde aquí es de cortesía.
  try { await xl.logProductsImport(ctx(), resumen, filas); } catch { /* sin bitácora */ }
}
