"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadAccountsData, type AccountsData } from "@turkana/core/pos-accounts";
import { buildLineItems } from "@/lib/sale-items";
import type { ReceiptData } from "@/lib/escpos";
import {
  comprobanteAbonoApartado, comprobanteAbonoCredito, comprobanteApartado, comprobanteEntrega,
} from "@turkana/core/pos-comprobantes";

export type { AccountsData };

type DB = ReturnType<typeof createAdminClient>;
type Method = "cash" | "debit" | "credit_card" | "amex" | "transfer";
const pesos = (n: number) => Math.round((n || 0) * 100);
const TAX_RATE = 0.16;

// Resultado de un abono (apartado o crédito), con su comprobante para imprimir.
export type AbonoResult = {
  ok: boolean;
  error?: string;
  appliedCents?: number;
  remainingCents?: number;
  comprobante?: ReceiptData;
};

async function layawayItems(db: DB, layawayId: string) {
  const { data } = await db
    .from("layaway_items")
    .select("variant_id, sku, name, unit_price_cents, quantity, total_cents")
    .eq("layaway_id", layawayId);
  return (data as unknown as {
    variant_id: string | null; sku: string; name: string;
    unit_price_cents: number; quantity: number; total_cents: number;
  }[]) ?? [];
}

// ── Apartados ────────────────────────────────────────────────────────────────
// Nace del carrito del POS: precios reales, varias piezas y reserva de cada una.
export async function createLayawayFromCart(input: {
  sessionId: string;
  customerId: string;
  items: { variantId: string; qty: number }[];
  anticipoCents: number;
  method: Method;
  dueDate?: string;
}): Promise<{ ok: boolean; error?: string; layawayId?: string; comprobante?: ReceiptData }> {
  const staff = await requireStaff();
  const db = createAdminClient();
  if (!input.customerId) return { ok: false, error: "El apartado requiere un cliente" };
  if (!input.items.length) return { ok: false, error: "Agrega piezas al apartado" };

  const built = await buildLineItems(db, input.items);
  if (!built.ok) return { ok: false, error: built.error };

  const total = built.lines.reduce((s, l) => s + l.totalCents, 0);
  if (total <= 0) return { ok: false, error: "Total inválido" };
  const anticipo = Math.max(0, Math.min(total, input.anticipoCents));

  const { data: lay, error } = await db
    .from("layaways")
    .insert({
      customer_id: input.customerId,
      // Se conserva variant_id cuando es una sola pieza (compatibilidad).
      variant_id: built.lines.length === 1 ? built.lines[0].variantId : null,
      total_cents: total, paid_cents: 0, status: "active",
      due_date: input.dueDate || null, created_by: staff.id,
    })
    .select("id, folio, created_at").single();
  if (error || !lay) return { ok: false, error: error?.message ?? "No se pudo crear el apartado" };
  const l = lay as { id: string; folio: string | null; created_at: string };
  const layawayId = l.id;
  const folio = l.folio ?? `AP-${layawayId.slice(0, 8).toUpperCase()}`;

  await db.from("layaway_items").insert(built.lines.map((l) => ({
    layaway_id: layawayId, variant_id: l.variantId, sku: l.sku, name: l.name,
    unit_price_cents: l.unitPriceCents, quantity: l.quantity, total_cents: l.totalCents,
  })));

  // Reservar cada pieza; si una falla, se libera lo ya reservado y se borra el apartado.
  const reserved: { variantId: string; qty: number }[] = [];
  for (const l of built.lines) {
    if (!l.tracksInventory) continue;
    const { error: resErr } = await db.rpc("reserve_stock", {
      p_variant: l.variantId, p_location_key: "tienda", p_qty: l.quantity,
    });
    if (resErr) {
      for (const r of reserved) {
        await db.rpc("release_reserved", { p_variant: r.variantId, p_location_key: "tienda", p_qty: r.qty });
      }
      await db.from("layaways").delete().eq("id", layawayId);
      const falta = String(resErr.message).includes("STOCK_INSUFICIENTE");
      return { ok: false, error: falta ? `Sin stock disponible para ${l.sku}` : `Reserva: ${resErr.message}` };
    }
    reserved.push({ variantId: l.variantId, qty: l.quantity });
  }

  // Anticipo: entra a caja con su método real (reference_type 'layaway').
  if (anticipo > 0) {
    const { error: payErr } = await db.rpc("pay_layaway", {
      p_layaway: layawayId, p_amount: anticipo, p_method: input.method,
      p_session: input.sessionId, p_by: staff.id,
    });
    if (payErr) return { ok: false, error: `Anticipo: ${payErr.message}` };
    const { error: movErr } = await db.from("cash_movements").insert({
      session_id: input.sessionId, type: "in", method: input.method, amount_cents: anticipo,
      reference_id: layawayId, reference_type: "layaway", notes: "Anticipo de apartado", created_by: staff.id,
    });
    if (movErr) return { ok: false, error: `Caja: ${movErr.message}` };
  }

  const { data: cust } = await db
    .from("customers").select("full_name, phone").eq("id", input.customerId).maybeSingle();
  const c = cust as { full_name: string; phone: string | null } | null;

  revalidatePath("/pos");
  return {
    ok: true,
    layawayId,
    comprobante: comprobanteApartado({
      folio, createdAt: l.created_at, total, anticipo, method: input.method, dueDate: input.dueDate,
      lines: built.lines.map((li) => ({ name: li.name, quantity: li.quantity, total_cents: li.totalCents })),
      customerName: c?.full_name ?? "—", customerPhone: c?.phone, attendedBy: staff.fullName,
    }),
  };
}

export async function addLayawayPayment(input: {
  sessionId: string; layawayId: string; amountCents: number; method: Method;
}): Promise<AbonoResult> {
  const staff = await requireStaff();
  const db = createAdminClient();
  if (input.amountCents <= 0) return { ok: false, error: "Importe inválido" };

  // El RPC topa el abono al saldo pendiente y devuelve lo aplicado.
  const { data: applied, error } = await db.rpc("pay_layaway", {
    p_layaway: input.layawayId, p_amount: input.amountCents, p_method: input.method,
    p_session: input.sessionId, p_by: staff.id,
  });
  if (error) {
    const msg = String(error.message);
    if (msg.includes("APARTADO_LIQUIDADO")) return { ok: false, error: "El apartado ya está liquidado" };
    if (msg.includes("APARTADO_NO_ACTIVO")) return { ok: false, error: "Apartado no disponible" };
    return { ok: false, error: msg };
  }
  const appliedCents = Number(applied ?? 0);

  const { error: movErr } = await db.from("cash_movements").insert({
    session_id: input.sessionId, type: "in", method: input.method, amount_cents: appliedCents,
    reference_id: input.layawayId, reference_type: "layaway", notes: "Abono de apartado", created_by: staff.id,
  });
  if (movErr) return { ok: false, error: `Caja: ${movErr.message}` };

  const { data: lay } = await db
    .from("layaways").select("folio, total_cents, paid_cents, due_date, customers(full_name)").eq("id", input.layawayId).maybeSingle();
  const l = lay as unknown as {
    folio: string | null; total_cents: number; paid_cents: number; due_date: string | null;
    customers: { full_name: string } | { full_name: string }[] | null;
  } | null;
  const customerName = (Array.isArray(l?.customers) ? l?.customers[0] : l?.customers)?.full_name ?? "—";
  const remaining = Math.max(0, (l?.total_cents ?? 0) - (l?.paid_cents ?? 0));

  revalidatePath("/pos");
  return {
    ok: true,
    appliedCents,
    remainingCents: remaining,
    comprobante: comprobanteAbonoApartado({
      folio: l?.folio ?? `AP-${input.layawayId.slice(0, 8).toUpperCase()}`,
      applied: appliedCents, method: input.method, customerName,
      total: l?.total_cents ?? 0, paid: l?.paid_cents ?? 0, remaining, dueDate: l?.due_date,
      attendedBy: staff.fullName,
    }),
  };
}

// Entrega del apartado liquidado: se convierte en venta y sale del inventario.
// El dinero YA entró como abonos en turnos anteriores, así que no genera movimiento
// de caja (el corte lo marca como "apartado liquidado").
export async function convertLayaway(input: {
  sessionId: string; layawayId: string;
}): Promise<{ ok: boolean; error?: string; comprobante?: ReceiptData }> {
  const staff = await requireStaff();
  const db = createAdminClient();

  const { data: lay } = await db
    .from("layaways").select("customer_id, variant_id, total_cents, paid_cents, status").eq("id", input.layawayId).maybeSingle();
  const l = lay as { customer_id: string; variant_id: string | null; total_cents: number; paid_cents: number; status: string } | null;
  if (!l || l.status !== "active") return { ok: false, error: "Apartado no disponible" };
  if (l.paid_cents < l.total_cents) return { ok: false, error: "Aún hay saldo pendiente por abonar" };

  // Partidas del apartado (los apartados viejos traen una sola por el backfill).
  const items = await layawayItems(db, input.layawayId);
  const lines = items.length
    ? items
    : [{ variant_id: l.variant_id, sku: "APARTADO", name: "Apartado", unit_price_cents: l.total_cents, quantity: 1, total_cents: l.total_cents }];

  // Precios con IVA incluido, igual que en la venta normal.
  const total = l.total_cents;
  const base = Math.round(total / (1 + TAX_RATE));
  const tax = total - base;

  const { data: order, error } = await db
    .from("orders").insert({
      channel: "pos", status: "completed", customer_id: l.customer_id,
      subtotal_cents: base, tax_cents: tax, total_cents: total,
      cash_session_id: input.sessionId, created_by: staff.id,
      notes: "Apartado liquidado — cobrado en abonos previos",
    }).select("id, order_number").single();
  if (error || !order) return { ok: false, error: error?.message ?? "No se pudo cerrar el apartado" };
  const o = order as { id: string; order_number: string };

  await db.from("order_items").insert(lines.map((it) => ({
    order_id: o.id, variant_id: it.variant_id, sku: it.sku, name: it.name,
    unit_price_cents: it.unit_price_cents, quantity: it.quantity, total_cents: it.total_cents,
  })));
  await db.from("payments").insert({ order_id: o.id, method: "layaway", amount_cents: total, status: "completed" });

  // Liberar la reserva ANTES de descontar: decrement_stock valida quantity - reserved.
  for (const it of lines) {
    if (!it.variant_id) continue;
    await db.rpc("release_reserved", { p_variant: it.variant_id, p_location_key: "tienda", p_qty: it.quantity });
    const { error: stockErr } = await db.rpc("decrement_stock", {
      p_variant: it.variant_id, p_location_key: "tienda", p_qty: it.quantity,
      p_ref_type: "layaway", p_ref_id: o.id,
    });
    if (stockErr) return { ok: false, error: `Stock: ${stockErr.message}` };
  }

  await db.from("layaways").update({ status: "completed", order_id: o.id }).eq("id", input.layawayId);

  revalidatePath("/pos");
  return {
    ok: true,
    comprobante: comprobanteEntrega({
      orderNumber: o.order_number, subtotal: base, tax, total, attendedBy: staff.fullName,
      lines: lines.map((it) => ({ name: it.name, quantity: it.quantity, total_cents: it.total_cents })),
    }),
  };
}

// ── Crédito a clientes (solo tienda física) ──────────────────────────────────
// El cargo NO se teclea a mano: nace de una venta a crédito (ver applySale en
// pos/actions.ts), que descuenta la pieza del inventario y liga el cargo a la orden.
// Aquí sólo se abre la cuenta y se reciben abonos.
export async function createCreditAccount(input: {
  customerId: string; limitPesos: number;
}): Promise<{ ok: boolean; error?: string }> {
  await requireStaff();
  const db = createAdminClient();
  if (!input.customerId) return { ok: false, error: "Selecciona un cliente" };
  const { error } = await db.from("credit_accounts").insert({
    customer_id: input.customerId, limit_cents: pesos(input.limitPesos), balance_cents: 0, status: "active",
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/pos");
  return { ok: true };
}

export async function addCreditPayment(input: {
  sessionId: string; accountId: string; amountCents: number; method: Method;
}): Promise<AbonoResult> {
  const staff = await requireStaff();
  const db = createAdminClient();
  if (input.amountCents <= 0) return { ok: false, error: "Importe inválido" };

  // El RPC topa el abono al saldo y devuelve lo aplicado.
  const { data: applied, error } = await db.rpc("pay_credit", {
    p_account: input.accountId, p_amount: input.amountCents, p_method: input.method,
    p_session: input.sessionId, p_by: staff.id,
  });
  if (error) {
    const msg = String(error.message);
    if (msg.includes("SIN_SALDO")) return { ok: false, error: "La cuenta no tiene saldo por cobrar" };
    return { ok: false, error: msg };
  }
  const appliedCents = Number(applied ?? 0);

  const { error: movErr } = await db.from("cash_movements").insert({
    session_id: input.sessionId, type: "in", method: input.method, amount_cents: appliedCents,
    reference_id: input.accountId, reference_type: "credit", notes: "Abono de crédito", created_by: staff.id,
  });
  if (movErr) return { ok: false, error: `Caja: ${movErr.message}` };

  const { data: acc } = await db
    .from("credit_accounts").select("limit_cents, balance_cents, customers(full_name)").eq("id", input.accountId).maybeSingle();
  const a = acc as unknown as {
    limit_cents: number; balance_cents: number;
    customers: { full_name: string } | { full_name: string }[] | null;
  } | null;
  const customerName = (Array.isArray(a?.customers) ? a?.customers[0] : a?.customers)?.full_name ?? "—";

  revalidatePath("/pos");
  return {
    ok: true,
    appliedCents,
    remainingCents: a?.balance_cents ?? 0,
    comprobante: comprobanteAbonoCredito({
      accountId: input.accountId, applied: appliedCents, method: input.method, customerName,
      limit: a?.limit_cents ?? 0, balance: a?.balance_cents ?? 0, attendedBy: staff.fullName,
    }),
  };
}

// ── Carga de datos para el panel ─────────────────────────────────────────────
// Vive en @turkana/core/pos-accounts, compartida con pos-client.
export async function getAccountsData(q?: string): Promise<AccountsData> {
  await requireStaff();
  return loadAccountsData(createAdminClient(), q);
}
