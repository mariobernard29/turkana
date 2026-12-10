// Pareja de app/admin/reportes/pdf-actions.ts: en la app el PDF se arma aquí
// mismo, con los números leídos con la sesión de quien entró (pdf-lib corre
// igual en el navegador que en el servidor).
import { buildKpiPdf, buildPiecesPdf, type PdfRes } from "@turkana/core/report-pdf";
import type { PiecesFilters, Range } from "@turkana/core/reports";
import { db } from "../../../supabase";

export type { PdfRes };

export async function kpiReportPdf(range: Range, desde?: string, hasta?: string): Promise<PdfRes> {
  return buildKpiPdf(db, range, desde, hasta);
}

export async function piecesReportPdf(range: Range, desde: string | undefined, hasta: string | undefined, filters: PiecesFilters): Promise<PdfRes> {
  return buildPiecesPdf(db, range, desde, hasta, filters);
}
