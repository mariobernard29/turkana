// El panel de apartados y cuentas de crédito del POS. Sólo lecturas, que la RLS
// permite al personal; lo usan la server action y pos-client.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { businessDayKey } from "./dates";

type DB = SupabaseClient<Database>;

// ── Carga de datos para el panel ─────────────────────────────────────────────
export type AccountsData = {
  layaways: { id: string; folio: string; customer: string; items: string; total: number; paid: number; dueDate: string | null }[];
  credits: { id: string; customer: string; limit: number; balance: number; overdue: boolean }[];
};

// `q` filtra por cliente o por folio del apartado (el panel llegaba a traer TODO).
export async function loadAccountsData(db: DB, q?: string): Promise<AccountsData> {
  const today = businessDayKey();
  const term = (q ?? "").trim();
  // Un folio (AP-000123 o "123") no debe filtrar la lista de créditos, que no tiene.
  const looksLikeFolio = /^(ap-?)?\d+$/i.test(term);

  let layQ = db
    .from("layaways")
    .select("id, folio, total_cents, paid_cents, due_date, customers!inner(full_name), layaway_items(name, quantity)")
    .eq("status", "active").order("created_at", { ascending: false }).limit(50);
  let accQ = db
    .from("credit_accounts")
    .select("id, limit_cents, balance_cents, status, customers!inner(full_name), credit_transactions(type, due_date)")
    .order("created_at", { ascending: false }).limit(50);
  if (term) {
    layQ = looksLikeFolio
      ? layQ.ilike("folio", `%${term.replace(/^ap-?/i, "")}%`)
      : layQ.ilike("customers.full_name", `%${term}%`);
    accQ = accQ.ilike("customers.full_name", `%${term}%`);
  }
  const [{ data: lays }, { data: accs }] = await Promise.all([layQ, accQ]);

  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);

  const layaways = ((lays as unknown as {
    id: string; folio: string | null; total_cents: number; paid_cents: number; due_date: string | null;
    customers: { full_name: string } | { full_name: string }[] | null;
    layaway_items: { name: string; quantity: number }[] | null;
  }[]) ?? []).map((l) => ({
    id: l.id,
    folio: l.folio ?? `AP-${l.id.slice(0, 8).toUpperCase()}`,
    customer: one(l.customers)?.full_name ?? "—",
    items: (l.layaway_items ?? []).map((it) => `${it.quantity}× ${it.name}`).join(" · ") || "Apartado",
    total: l.total_cents, paid: l.paid_cents, dueDate: l.due_date,
  }));

  const credits = ((accs as unknown as {
    id: string; limit_cents: number; balance_cents: number; status: string;
    customers: { full_name: string } | { full_name: string }[] | null;
    credit_transactions: { type: string; due_date: string | null }[] | null;
  }[]) ?? []).map((a) => {
    const overdue = (a.credit_transactions ?? []).some((t) => t.type === "charge" && t.due_date && t.due_date < today) && a.balance_cents > 0;
    return { id: a.id, customer: one(a.customers)?.full_name ?? "—", limit: a.limit_cents, balance: a.balance_cents, overdue };
  });

  return { layaways, credits };
}
