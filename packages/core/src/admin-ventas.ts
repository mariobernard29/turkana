// Las ventas del panel admin: la lista, el detalle y el ticket reconstruido.
//
// Reciben el cliente de Supabase: la web los llama con la llave de servicio y la
// caja de escritorio con la sesión de quien entró (la RLS deja leer orders,
// order_items y payments al personal).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, TablesUpdate } from "./database.types";
import type { ReceiptData } from "./receipt-layout";
import { formatMXN } from "./utils";
import { storeDayRange } from "./dates";

type DB = SupabaseClient<Database>;
type One<T> = T | T[] | null;
export const pick = <T,>(v: One<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export type OrderRow = {
  id: string;
  order_number: string;
  channel: string;
  status: string;
  total_cents: number;
  created_at: string;
  customers: One<{ full_name: string }>;
};

export type OrderFilters = { canal?: string; desde?: string; hasta?: string; folio?: string };

export async function loadOrders(db: DB, f: OrderFilters = {}): Promise<OrderRow[]> {
  let q = db
    .from("orders")
    .select("id, order_number, channel, status, total_cents, created_at, customers(full_name)")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (f.canal === "pos" || f.canal === "ecommerce") q = q.eq("channel", f.canal);
  // Días de la tienda, no de UTC: "T00:00:00" sin zona corría el día 7 horas y
  // dejaba fuera lo vendido en la tarde-noche.
  const DIA = /^\d{4}-\d{2}-\d{2}$/;
  if (f.desde && DIA.test(f.desde)) q = q.gte("created_at", storeDayRange(f.desde).from.toISOString());
  if (f.hasta && DIA.test(f.hasta)) q = q.lt("created_at", storeDayRange(f.hasta).to.toISOString());
  if (f.folio?.trim()) q = q.ilike("order_number", `%${f.folio.trim()}%`);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data as unknown as OrderRow[]) ?? [];
}

export type OrderDetail = {
  id: string;
  order_number: string;
  channel: string;
  status: string;
  subtotal_cents: number;
  discount_cents: number;
  shipping_cents: number;
  tax_cents: number;
  total_cents: number;
  rewards_earned_cents: number;
  shipping_method: string | null;
  created_at: string;
  customers: One<{ full_name: string; email: string | null; phone: string | null }>;
  shipping_address: One<{
    street: string; ext_number: string | null; int_number: string | null;
    postal_code: string | null; neighborhood: string | null; city: string | null;
    state: string | null; references_note: string | null;
  }>;
  order_items: { sku: string; name: string; quantity: number; unit_price_cents: number; total_cents: number }[];
  // `efectivo`: lo que anotó la caja al cobrar (0049), dentro de payments.raw.
  payments: { method: string; amount_cents: number; status: string; created_at: string; efectivo?: { received_cents: number; change_cents: number; bills?: number[] } | null }[];
};

const DETALLE =
  "*, customers(full_name, email, phone), shipping_address:customer_addresses(street, ext_number, int_number, postal_code, neighborhood, city, state, references_note), order_items(sku, name, quantity, unit_price_cents, total_cents), payments(method, amount_cents, status, created_at, efectivo:raw->efectivo)";

export async function loadOrder(db: DB, id: string): Promise<OrderDetail | null> {
  const { data, error } = await db.from("orders").select(DETALLE).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data as unknown as OrderDetail | null;
}

/** "TK-000123" tal cual, o sólo el número ("123") como se lee rápido del ticket. */
export function normalizarFolio(folio: string): string {
  const f = folio.trim().toUpperCase();
  return /^\d+$/.test(f) ? `TK-${f.padStart(6, "0")}` : f;
}

/** Por folio exacto (lo que viene impreso en el ticket). */
export async function loadOrderByNumber(db: DB, folio: string): Promise<OrderDetail | null> {
  const { data, error } = await db.from("orders").select(DETALLE).eq("order_number", normalizarFolio(folio)).is("deleted_at", null).maybeSingle();
  if (error) throw new Error(error.message);
  return data as unknown as OrderDetail | null;
}

// El ticket reconstruido desde la orden guardada, con su folio y fecha originales.
export function receiptFromOrder(order: OrderDetail): ReceiptData {
  const ef = (order.payments ?? []).find((p) => p.method === "cash" && p.status === "completed" && p.efectivo)?.efectivo;
  return {
    docType: "sale",
    orderNumber: order.order_number,
    items: (order.order_items ?? []).map((it) => ({ name: it.name, quantity: it.quantity, total_cents: it.total_cents })),
    subtotal: order.subtotal_cents,
    tax: order.tax_cents,
    total: order.total_cents,
    discountCents: order.discount_cents ?? 0,
    payments: (order.payments ?? [])
      .filter((p) => p.status === "completed")
      .map((p) => ({ method: p.method, amount_cents: p.amount_cents })),
    cash: ef ? { received: ef.received_cents, change: ef.change_cents, bills: ef.bills } : undefined,
    dateIso: order.created_at,
    reprint: true,
    // En línea el envío se suma al total; sin esta línea el ticket no cuadraría.
    // Una venta cancelada se marca para que su ticket no pase por válido.
    sections: [
      ...(order.shipping_cents > 0 ? [{ rows: [{ label: "Envío", value: formatMXN(order.shipping_cents) }] }] : []),
      ...(order.status === "cancelled" ? [{ rows: [{ label: "*** VENTA CANCELADA ***", strong: true }] }] : []),
    ],
  };
}

// ── Cancelar y corregir pagos ────────────────────────────────────────────────
// Las dos cosas las hace la base en una sola transacción (migración 0046:
// pos_sale_cancel y pos_sale_update_payments), que además revisa que quien lo
// pide sea administrador. La caja de escritorio las llama con la sesión de quien
// entró; un servidor con la llave de servicio tiene que decir quién es en actorId.
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = (db: DB): Rpc => (db as unknown as { rpc: Rpc }).rpc.bind(db);

const money = (c: number) => formatMXN(c);

export async function cancelSale(
  db: DB,
  orderId: string,
  reason: string,
  actorId?: string,
): Promise<{ ok: boolean; error?: string; note?: string }> {
  if (!reason.trim()) return { ok: false, error: "Indica el motivo de la cancelación" };
  const { data, error } = await rpc(db)("pos_sale_cancel", {
    p: { order_id: orderId, reason: reason.trim(), ...(actorId ? { actor_id: actorId } : {}) },
  });
  if (error) return { ok: false, error: error.message };
  const r = data as { open_turn: boolean; refund_cents: number; restored: number };
  const piezas = r.restored ? ` ${r.restored} pieza(s) de vuelta al inventario.` : "";
  const note = r.open_turn
    ? `Venta cancelada. Se deshizo el cobro en el turno abierto: el corte queda como si no hubiera pasado.${piezas}`
    : r.refund_cents > 0
      ? `Venta cancelada. Se registró un reembolso de ${money(r.refund_cents)} en la caja abierta (el corte anterior no se modificó).${piezas}`
      : `Venta cancelada.${piezas}`;
  return { ok: true, note };
}

export async function updateSalePayments(
  db: DB,
  orderId: string,
  splits: { method: string; amountCents: number }[],
  actorId?: string,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await rpc(db)("pos_sale_update_payments", {
    p: {
      order_id: orderId,
      splits: (splits ?? []).map((s) => ({ method: s.method, amount_cents: s.amountCents })),
      ...(actorId ? { actor_id: actorId } : {}),
    },
  });
  return error ? { ok: false, error: error.message } : { ok: true };
}

// ── Pedidos en línea: estado, correos y guía ────────────────────────────────
// Lo comparten el panel web (con la llave de servicio, manda por Resend) y la
// app de escritorio (con la sesión de quien entró, manda por la Edge Function
// `notify`). Quién manda el correo lo pone quien llama, en `enviar`: aquí sólo
// se decide qué se guarda y a quién se le escribe.
//
// La bitácora (`audit_logs`): desde la app la escribe quien entró, a su nombre
// (migración 0048). Si falla no frena la acción: el pedido ya cambió.

export const ORDER_STATUSES = [
  "pending", "paid", "preparing", "shipped", "delivered", "completed", "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Las plantillas de pedido que se mandan a mano desde la ficha de la venta. */
export type OrderEmailTemplate = "order_placed" | "payment_confirmed" | "order_prepared" | "order_shipped" | "order_delivered";

/** Lo que necesita cualquier correo de pedido. La paquetería va por su clave. */
export type OrderEmailData = { customer_name: string; order_number: string; carrier_key?: string; tracking?: string };
export type EnviarCorreoPedido = (template: OrderEmailTemplate, to: string, data: OrderEmailData) => Promise<{ ok: boolean; error?: string }>;

type Res = { ok: boolean; error?: string };
type Ctx = { db: DB; staffId: string };

async function marcarEnvio(db: DB, orderId: string, patch: TablesUpdate<"shipments">) {
  const { data: ship } = await db.from("shipments").select("id").eq("order_id", orderId).maybeSingle();
  const r = ship
    ? await db.from("shipments").update(patch).eq("id", (ship as { id: string }).id)
    : await db.from("shipments").insert({ order_id: orderId, ...patch } as never);
  if (r.error) throw new Error(r.error.message);
}

async function bitacora(db: DB, row: Record<string, unknown>) {
  await db.from("audit_logs").insert(row as never); // de cortesía: si falla, no frena
}

export async function updateOrderStatus(ctx: Ctx, orderId: string, status: OrderStatus): Promise<Res> {
  if (!ORDER_STATUSES.includes(status)) return { ok: false, error: "Estado inválido" };
  const { error } = await ctx.db.from("orders").update({ status }).eq("id", orderId);
  if (error) return { ok: false, error: error.message };
  try {
    if (status === "shipped") await marcarEnvio(ctx.db, orderId, { status: "shipped", shipped_at: new Date().toISOString() });
    if (status === "delivered") await marcarEnvio(ctx.db, orderId, { status: "delivered", delivered_at: new Date().toISOString() });
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  await bitacora(ctx.db, { actor_id: ctx.staffId, action: `order.status.${status}`, entity_type: "orders", entity_id: orderId });
  return { ok: true };
}

async function clienteDelPedido(db: DB, orderId: string) {
  const { data } = await db.from("orders").select("order_number, customers(full_name, email)").eq("id", orderId).maybeSingle();
  const o = data as unknown as { order_number: string; customers: One<{ full_name: string; email: string | null }> } | null;
  if (!o) return null;
  const c = pick(o.customers);
  return { orderNumber: o.order_number, name: c?.full_name ?? "", email: c?.email?.trim() || null };
}

export async function sendOrderEmail(ctx: Ctx, orderId: string, template: OrderEmailTemplate, enviar: EnviarCorreoPedido): Promise<Res> {
  const info = await clienteDelPedido(ctx.db, orderId);
  if (!info) return { ok: false, error: "Pedido no encontrado" };
  if (!info.email) return { ok: false, error: "El cliente no tiene correo registrado" };
  const res = await enviar(template, info.email, { customer_name: info.name, order_number: info.orderNumber });
  if (res.ok) {
    await ctx.db.from("notifications").insert({
      type: "email_sent",
      title: "Correo enviado al cliente",
      body: `${template} → ${info.email} (orden ${info.orderNumber})`,
      data: { order_id: orderId, template },
      target_role: "admin",
    });
  }
  return res;
}

/** Guarda paquetería y guía, marca el pedido como enviado y le avisa al cliente. */
export async function sendShippingGuide(ctx: Ctx, orderId: string, carrier: string, tracking: string, enviar: EnviarCorreoPedido): Promise<Res> {
  const guia = tracking.trim();
  if (!carrier) return { ok: false, error: "Selecciona la paquetería" };
  if (!guia) return { ok: false, error: "Ingresa el número de guía" };
  const info = await clienteDelPedido(ctx.db, orderId);
  if (!info) return { ok: false, error: "Pedido no encontrado" };
  if (!info.email) return { ok: false, error: "El cliente no tiene correo registrado" };

  try {
    await marcarEnvio(ctx.db, orderId, { status: "shipped", shipped_at: new Date().toISOString(), carrier, tracking_number: guia });
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const { error } = await ctx.db.from("orders").update({ status: "shipped" }).eq("id", orderId);
  if (error) return { ok: false, error: error.message };

  const res = await enviar("order_shipped", info.email, {
    customer_name: info.name, order_number: info.orderNumber, carrier_key: carrier, tracking: guia,
  });
  if (!res.ok) return res;
  await bitacora(ctx.db, { actor_id: ctx.staffId, action: "order.shipped.guide", entity_type: "orders", entity_id: orderId, after: { carrier, tracking: guia } });
  return { ok: true };
}

/** Marca el pedido como entregado y manda el correo de agradecimiento. */
export async function sendDeliveredThankYou(ctx: Ctx, orderId: string, enviar: EnviarCorreoPedido): Promise<Res> {
  const info = await clienteDelPedido(ctx.db, orderId);
  if (!info) return { ok: false, error: "Pedido no encontrado" };
  if (!info.email) return { ok: false, error: "El cliente no tiene correo registrado" };

  const { error } = await ctx.db.from("orders").update({ status: "delivered" }).eq("id", orderId);
  if (error) return { ok: false, error: error.message };
  try {
    await marcarEnvio(ctx.db, orderId, { status: "delivered", delivered_at: new Date().toISOString() });
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const res = await enviar("order_delivered", info.email, { customer_name: info.name, order_number: info.orderNumber });
  if (!res.ok) return res;
  await bitacora(ctx.db, { actor_id: ctx.staffId, action: "order.delivered.thanks", entity_type: "orders", entity_id: orderId });
  return { ok: true };
}
