// Cortes de caja y monitor de movimientos del panel admin. Lo comparten la web
// (llave de servicio) y la caja de escritorio (sesión del personal; cash_* es
// is_staff() en la RLS). Los indicadores y las piezas viven en reports.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { storeDayRange } from "./dates";
import { formatMXN } from "./utils";

type DB = SupabaseClient<Database>;

export type CutFilters = { desde?: string; hasta?: string; lote?: string };
export type CutRow = {
  id: string;
  opened_at: string;
  closed_at: string | null;
  opening_float_cents: number;
  counted_cash_cents: number | null;
  counted_card_cents: number | null;
  counted_debit_cents: number | null;
  counted_credit_cents: number | null;
  counted_amex_cents: number | null;
  counted_transfer_cents: number | null;
  expected_cash_cents: number | null;
  difference_cents: number | null;
  cashier_id: string;
  cash_registers: { name: string } | { name: string }[] | null;
};
export type CutMovs = { gastos: number; ingresos: number; conceptos: string[] };
export type CutsData = { rows: CutRow[]; names: Record<string, string>; movs: Record<string, CutMovs> };

export async function loadCuts(db: DB, f: CutFilters): Promise<CutsData> {
  let q = db
    .from("cash_sessions")
    .select("id, opened_at, closed_at, opening_float_cents, counted_cash_cents, counted_card_cents, counted_debit_cents, counted_credit_cents, counted_amex_cents, counted_transfer_cents, expected_cash_cents, difference_cents, cashier_id, cash_registers(name)")
    .eq("status", "closed")
    .order("closed_at", { ascending: false })
    .limit(200);
  // Los límites son días de la tienda, no cadenas sueltas que Postgres lea en UTC.
  if (f.desde) q = q.gte("closed_at", storeDayRange(f.desde).from.toISOString());
  if (f.hasta) q = q.lt("closed_at", storeDayRange(f.hasta).to.toISOString());
  if (f.lote) q = q.ilike("id", `${f.lote}%`);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const rows = (data as unknown as CutRow[]) ?? [];

  const ids = [...new Set(rows.map((r) => r.cashier_id))];
  const names: Record<string, string> = {};
  if (ids.length) {
    const { data: profs } = await db.from("profiles").select("id, full_name").in("id", ids);
    for (const p of (profs as unknown as { id: string; full_name: string }[]) ?? []) names[p.id] = p.full_name;
  }

  // Gastos e ingresos del turno. No viven en cash_sessions —son movimientos—,
  // pero explican por qué el efectivo esperado no es sólo ventas más fondo.
  const movs: Record<string, CutMovs> = {};
  if (rows.length) {
    const { data: ms } = await db
      .from("cash_movements")
      .select("session_id, type, amount_cents, notes")
      .in("session_id", rows.map((r) => r.id))
      .in("type", ["expense", "in"]);
    for (const m of (ms as unknown as { session_id: string; type: string; amount_cents: number; notes: string | null }[]) ?? []) {
      const acc = movs[m.session_id] ?? { gastos: 0, ingresos: 0, conceptos: [] };
      if (m.type === "expense") acc.gastos += m.amount_cents;
      else acc.ingresos += m.amount_cents;
      if (m.notes) acc.conceptos.push(`${m.type === "expense" ? "−" : "+"}${formatMXN(m.amount_cents)} ${m.notes}`);
      movs[m.session_id] = acc;
    }
  }
  return { rows, names, movs };
}

export type MovementFilters = { tipo?: string; metodo?: string; desde?: string; hasta?: string };
export type MovementRow = {
  id: string; type: string; method: string | null; amount_cents: number;
  notes: string | null; created_at: string; reference_type: string | null;
};

export async function loadMovements(db: DB, f: MovementFilters): Promise<MovementRow[]> {
  let q = db.from("cash_movements").select("id, type, method, amount_cents, notes, created_at, reference_type").order("created_at", { ascending: false }).limit(500);
  if (f.tipo) q = q.eq("type", f.tipo);
  if (f.metodo) q = q.eq("method", f.metodo);
  if (f.desde) q = q.gte("created_at", `${f.desde}T00:00:00`);
  if (f.hasta) q = q.lte("created_at", `${f.hasta}T23:59:59`);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data as unknown as MovementRow[]) ?? [];
}
