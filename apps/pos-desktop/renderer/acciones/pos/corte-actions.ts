// Pareja de app/pos/corte-actions.ts: el ticket del corte, armado con la
// sesión de quien entró (cash_* es is_staff() en la RLS).
import { loadCashCutReport, loadOpenSessions, type OpenSession } from "@turkana/core/cash-report";
import { buildCashCutReceipt } from "@turkana/core/cash-receipt";
import type { ReceiptData } from "@turkana/core/escpos";
import { db } from "../../supabase";

export async function getOpenSessionInfo(sessionId: string): Promise<OpenSession | null> {
  const all = await loadOpenSessions(db);
  return all.find((s) => s.id === sessionId) ?? null;
}

export async function getCashCutReceipt(sessionId: string): Promise<{ ok: boolean; receipt?: ReceiptData; error?: string }> {
  const report = await loadCashCutReport(db, sessionId);
  if (!report) return { ok: false, error: "Turno no encontrado" };
  return { ok: true, receipt: buildCashCutReceipt(report) };
}
