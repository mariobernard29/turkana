// El Excel del catálogo todavía corre en el servidor de la web (ExcelJS del lado
// de Node). Mientras se pasa, la app lo dice en vez de fallar callada.
const EN_LA_WEB = "La importación y exportación por Excel todavía se hace en el panel web.";

export type ImportSummary = {
  creados: number; actualizados: number; sinCambios: number; variantesNuevas: number;
  piezasCargadas: number; categoriasCreadas: string[]; avisos: string[];
};
export type ParsedProduct = { slug: string; head: Record<string, unknown>; rows: Record<string, unknown>[] };
export type ParseResult = { ok: boolean; error?: string; productos: ParsedProduct[]; filas: number; avisos: string[] };

const vacio = (): ImportSummary => ({ creados: 0, actualizados: 0, sinCambios: 0, variantesNuevas: 0, piezasCargadas: 0, categoriasCreadas: [], avisos: [] });

export async function exportProductsExcel(): Promise<{ ok: boolean; error?: string; fileBase64?: string; fileName?: string }> {
  return { ok: false, error: EN_LA_WEB };
}
export async function parseProductsExcel(_fileBase64: string): Promise<ParseResult> {
  return { ok: false, error: EN_LA_WEB, productos: [], filas: 0, avisos: [] };
}
export async function importProductsChunk(_productos: ParsedProduct[]): Promise<{ ok: boolean; error?: string } & ImportSummary> {
  return { ok: false, error: EN_LA_WEB, ...vacio() };
}
export async function logProductsImport(_resumen: ImportSummary, _filas: number): Promise<void> {}
