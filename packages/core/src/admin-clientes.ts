// Clientes, apartados y créditos del panel admin: SÓLO consulta y
// administración. Todo lo que mueve dinero (abonos, entrega del apartado) vive
// en el POS, donde hay un turno abierto y cuadra en el corte.
//
// Recibe el cliente de Supabase (llave de servicio en la web, sesión del
// personal en la caja de escritorio) o `ctx` cuando escribe.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { businessDayKey } from "./dates";
import type { AdminCtx } from "./admin-catalogo";

type DB = SupabaseClient<Database>;
type Res = { ok: boolean; error?: string };
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);

export type CustomerRow = { id: string; full_name: string; email: string | null; phone: string | null };
export type LayawayRow = { id: string; customer: string; item: string; total: number; paid: number; dueDate: string | null; status: string };
export type CreditRow = { id: string; customer: string; limit: number; balance: number; status: string; overdue: boolean };

export async function loadCustomers(db: DB, q?: string): Promise<CustomerRow[]> {
  let query = db.from("customers").select("id, full_name, email, phone")
    .is("deleted_at", null).order("created_at", { ascending: false }).limit(100);
  if (q && q.trim()) {
    const term = q.trim().replace(/[%,()]/g, "");
    query = query.or(`full_name.ilike.%${term}%,email.ilike.%${term}%,phone.ilike.%${term}%`);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data as unknown as CustomerRow[]) ?? [];
}

export async function loadCustomerCounts(db: DB): Promise<{ layaways: number; credits: number }> {
  const [{ count: lay }, { count: cred }] = await Promise.all([
    db.from("layaways").select("id", { count: "exact", head: true }).eq("status", "active"),
    db.from("credit_accounts").select("id", { count: "exact", head: true }).gt("balance_cents", 0),
  ]);
  return { layaways: lay ?? 0, credits: cred ?? 0 };
}

type RawLay = {
  id: string; total_cents: number; paid_cents: number; due_date: string | null; status: string;
  customers?: { full_name: string } | { full_name: string }[] | null;
  layaway_items: { name: string; quantity: number }[] | null;
};
const layRow = (l: RawLay, customer?: string): LayawayRow => ({
  id: l.id,
  customer: customer ?? one(l.customers ?? null)?.full_name ?? "—",
  item: (l.layaway_items ?? []).map((it) => `${it.quantity}× ${it.name}`).join(" · ") || "Apartado",
  total: l.total_cents, paid: l.paid_cents, dueDate: l.due_date, status: l.status,
});

type RawCred = {
  id: string; limit_cents: number; balance_cents: number; status: string;
  customers?: { full_name: string } | { full_name: string }[] | null;
  credit_transactions: { type: string; due_date: string | null }[] | null;
};
const credRow = (a: RawCred, today: string, customer?: string): CreditRow => ({
  id: a.id,
  customer: customer ?? one(a.customers ?? null)?.full_name ?? "—",
  limit: a.limit_cents, balance: a.balance_cents, status: a.status,
  overdue: (a.credit_transactions ?? []).some((t) => t.type === "charge" && t.due_date && t.due_date < today) && a.balance_cents > 0,
});

export async function loadLayaways(db: DB): Promise<LayawayRow[]> {
  const { data, error } = await db.from("layaways")
    .select("id, total_cents, paid_cents, due_date, status, customers(full_name), layaway_items(name, quantity)")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data as unknown as RawLay[]) ?? []).map((l) => layRow(l));
}

export async function loadCredits(db: DB): Promise<CreditRow[]> {
  const today = businessDayKey();
  const { data, error } = await db.from("credit_accounts")
    .select("id, limit_cents, balance_cents, status, customers(full_name), credit_transactions(type, due_date)")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data as unknown as RawCred[]) ?? []).map((a) => credRow(a, today));
}

export type CustomerDetail = {
  customer: {
    full_name: string; email: string | null; phone: string | null;
    customer_addresses: { street: string; ext_number: string | null; city: string | null; state: string | null; postal_code: string | null }[] | null;
  };
  orders: { id: string; order_number: string; status: string; total_cents: number; channel: string; created_at: string }[];
  layRows: LayawayRow[];
  credRows: CreditRow[];
};

export async function loadCustomerDetail(db: DB, id: string): Promise<CustomerDetail | null> {
  const today = businessDayKey();
  const [cust, orders, credits, layaways] = await Promise.all([
    db.from("customers").select("full_name, email, phone, customer_addresses(street, ext_number, city, state, postal_code)").eq("id", id).maybeSingle(),
    db.from("orders").select("id, order_number, status, total_cents, channel, created_at").eq("customer_id", id).is("deleted_at", null).order("created_at", { ascending: false }).limit(50),
    db.from("credit_accounts").select("id, limit_cents, balance_cents, status, credit_transactions(type, due_date)").eq("customer_id", id),
    db.from("layaways").select("id, total_cents, paid_cents, status, due_date, layaway_items(name, quantity)").eq("customer_id", id).order("created_at", { ascending: false }),
  ]);
  if (cust.error) throw new Error(cust.error.message);
  const c = cust.data as CustomerDetail["customer"] | null;
  if (!c) return null;
  return {
    customer: c,
    orders: (orders.data as unknown as CustomerDetail["orders"]) ?? [],
    layRows: ((layaways.data as unknown as RawLay[]) ?? []).map((l) => layRow(l, c.full_name)),
    credRows: ((credits.data as unknown as RawCred[]) ?? []).map((a) => credRow(a, today, c.full_name)),
  };
}

// ── Escrituras ────────────────────────────────────────────────────────────────
const pesos = (n: number) => Math.round((n || 0) * 100);

/**
 * Cancela un apartado y libera sus piezas, en una transacción en la base
 * (pos_layaway_cancel, migración 0044). Pide la sesión de alguien del personal:
 * con la llave de servicio no hay a quién atribuirlo.
 */
export async function cancelLayawayRpc(ctx: AdminCtx, layawayId: string): Promise<Res> {
  const { error } = await ctx.db.rpc("pos_layaway_cancel" as never, { p: { layaway_id: layawayId } } as never);
  if (!error) return { ok: true };
  if (error.code === "PGRST202") return { ok: false, error: "Falta aplicar la migración 0044 en la base para cancelar apartados desde aquí." };
  return { ok: false, error: error.message };
}

export async function setCreditLimit(ctx: AdminCtx, accountId: string, limitPesos: number): Promise<Res> {
  const { error } = await ctx.db.from("credit_accounts").update({ limit_cents: pesos(limitPesos) }).eq("id", accountId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function toggleCreditStatus(ctx: AdminCtx, accountId: string, status: "active" | "suspended"): Promise<Res> {
  const { error } = await ctx.db.from("credit_accounts").update({ status }).eq("id", accountId);
  return error ? { ok: false, error: error.message } : { ok: true };
}
