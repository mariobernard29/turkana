"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { requireStaff } from "@/lib/auth";
import { REGISTER_COOKIE, REGISTER_COOKIE_MAX_AGE } from "@/lib/pos-register";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient as createSessionClient } from "@/lib/supabase/server";
import { checkLowStockAfterSale, notifyCashCut } from "@/lib/admin-alerts";
import type { PaymentMethod } from "@/lib/payments";
import { CARD_METHODS } from "@/lib/payments";
import type { CashTotals } from "@/lib/cash";
import { loadCashCutReport, loadSessionTotals } from "@/lib/cash-report";
import { buildCashCutReceipt } from "@/lib/cash-receipt";
import { buildLineItems } from "@/lib/sale-items";
import type { ReceiptData } from "@/lib/escpos";
import type { TablesInsert } from "@turkana/core/database.types";

type DB = ReturnType<typeof createAdminClient>;
const TAX_RATE = 0.16;

// ── Caja del equipo ──────────────────────────────────────────────────────────
// Cada equipo (la PC del mostrador, el iPad) se amarra a una caja y ahí se queda.
// La cookie es la que lee el server component del POS; el cliente la espeja en
// localStorage para poder seguir sabiéndolo sin red.
export async function selectRegister(registerId: string): Promise<{ ok: boolean; error?: string }> {
  await requireStaff();
  const db = createAdminClient();

  const { data } = await db
    .from("cash_registers").select("id").eq("id", registerId).eq("is_active", true).maybeSingle();
  if (!data) return { ok: false, error: "Esa caja ya no existe" };

  const jar = await cookies();
  jar.set(REGISTER_COOKIE, registerId, {
    path: "/", maxAge: REGISTER_COOKIE_MAX_AGE, sameSite: "lax",
  });

  revalidatePath("/pos");
  return { ok: true };
}

export async function forgetRegister(): Promise<{ ok: boolean }> {
  await requireStaff();
  const jar = await cookies();
  jar.delete(REGISTER_COOKIE);
  revalidatePath("/pos");
  return { ok: true };
}

// Deja rastro de qué equipo es cuál y a qué caja pertenece: sin esto la lista de
// equipos del admin son puros UUID sin dueño.
async function registerDevice(
  db: DB,
  input: { registerId: string; deviceId?: string; deviceName?: string; platform?: string },
) {
  if (!input.deviceId) return;
  await db.from("devices").upsert(
    {
      id: input.deviceId,
      name: input.deviceName || "POS",
      platform: input.platform || "web",
      register_id: input.registerId,
      last_seen_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );
}

// ── Apertura de caja ─────────────────────────────────────────────────────────
export async function openSession(input: {
  registerId: string;
  openingFloatPesos: number;
  deviceId?: string;
  deviceName?: string;
  platform?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const staff = await requireStaff();
  const db = createAdminClient();

  if (!input.registerId) return { ok: false, error: "Este equipo no tiene caja asignada" };

  // Un turno por CAJA, no uno por tienda: el mostrador y el iPad tienen cajón,
  // fondo y corte propios. Si esta caja ya tiene turno abierto —lo haya abierto
  // quien sea— se sigue usando ese.
  const { data: existing } = await db
    .from("cash_sessions").select("id")
    .eq("register_id", input.registerId).eq("status", "open")
    .maybeSingle();
  if (existing) {
    await registerDevice(db, input);
    return { ok: true };
  }

  const { error } = await db.from("cash_sessions").insert({
    register_id: input.registerId,
    cashier_id: staff.id,
    device_id: input.deviceId || null,
    opening_float_cents: Math.round((input.openingFloatPesos || 0) * 100),
    status: "open",
  });
  // El índice único parcial (register_id, status='open') evita dos turnos en la
  // misma caja si dos equipos la abren al mismo tiempo; en ese caso ya hay turno
  // y se continúa con él.
  if (error) {
    if (error.code === "23505") return { ok: true };
    return { ok: false, error: error.message };
  }

  await registerDevice(db, input);
  revalidatePath("/pos");
  return { ok: true };
}

// ── Venta ────────────────────────────────────────────────────────────────────
export type SaleResult = {
  ok: boolean;
  error?: string;
  ticket?: {
    orderNumber: string;
    items: { name: string; sku: string; quantity: number; total_cents: number }[];
    subtotal: number;
    tax: number;
    total: number;
    discountCents: number;
    payments: { method: string; amount_cents: number }[];
  };
};

export type PaymentSplit = { method: PaymentMethod; amountCents: number };
export type DiscountInput = { cents: number; authorizedBy?: string; concept?: string };
// Datos del fiado (método de pago 'credit'): la pieza se entrega y queda el saldo.
export type CreditInput = { dueDate?: string; authorizedBy?: string; notes?: string };

type ServiceInput = { concept: string; description?: string; amountCents: number };
type SaleInput = {
  sessionId: string;
  deviceId?: string; // desde qué equipo se cobró
  items: { variantId: string; qty: number }[];
  services?: ServiceInput[];
  payments: PaymentSplit[];
  customerId?: string; // cliente de la venta (requerido para Rewards y fiado)
  discount?: DiscountInput;
  credit?: CreditInput;
};

const DEFAULT_CREDIT_LIMIT = 500000; // $5,000 si no hay ajuste configurado

// Cuenta de crédito del cliente: se toma la activa más reciente o se crea.
async function resolveCreditAccount(
  db: DB,
  customerId: string,
): Promise<{ ok: true; id: string; limitCents: number; balanceCents: number } | { ok: false; error: string }> {
  const { data } = await db
    .from("credit_accounts")
    .select("id, limit_cents, balance_cents, status")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });
  const accounts = (data as unknown as { id: string; limit_cents: number; balance_cents: number; status: string }[]) ?? [];

  const active = accounts.find((a) => a.status === "active");
  if (active) return { ok: true, id: active.id, limitCents: active.limit_cents, balanceCents: active.balance_cents };
  if (accounts.length) return { ok: false, error: "La cuenta de crédito del cliente está suspendida" };

  const { data: setting } = await db.from("app_settings").select("value").eq("key", "credit_default_limit_cents").maybeSingle();
  const limitCents = Number((setting as { value: string } | null)?.value ?? DEFAULT_CREDIT_LIMIT) || DEFAULT_CREDIT_LIMIT;
  const { data: created, error } = await db
    .from("credit_accounts")
    .insert({ customer_id: customerId, limit_cents: limitCents, balance_cents: 0, status: "active" })
    .select("id").single();
  if (error || !created) return { ok: false, error: error?.message ?? "No se pudo abrir la cuenta de crédito" };
  return { ok: true, id: (created as { id: string }).id, limitCents, balanceCents: 0 };
}

// Lógica de venta reutilizable (POS online y sincronización offline).
async function applySale(
  db: DB,
  staffId: string,
  input: SaleInput,
): Promise<SaleResult & { conflict?: boolean }> {
  const services = (input.services ?? []).filter((s) => s.concept && s.amountCents > 0);
  if (!input.items.length && services.length === 0)
    return { ok: false, error: "El ticket está vacío" };

  const ids = input.items.map((i) => i.variantId);

  const built = await buildLineItems(db, input.items);
  if (!built.ok) return { ok: false, error: built.error };
  const tracked = new Map(built.lines.map((l) => [l.variantId, l.tracksInventory]));

  // Stock de tienda (validación previa).
  const { data: loc } = await db
    .from("inventory_locations").select("id").eq("key", "tienda").maybeSingle();
  if (!loc) return { ok: false, error: "Almacén tienda no configurado" };
  const tiendaId = (loc as { id: string }).id;
  const { data: sData } = await db
    .from("stock_levels").select("variant_id, quantity, reserved")
    .eq("location_id", tiendaId).in("variant_id", ids);
  const smap = new Map(
    ((sData as unknown as { variant_id: string; quantity: number; reserved: number }[]) ?? [])
      .map((s) => [s.variant_id, Math.max(0, s.quantity - s.reserved)]),
  );

  let goods = 0; // importe con IVA incluido
  const orderItems: Omit<TablesInsert<"order_items">, "order_id">[] = [];
  const ticketItems: NonNullable<SaleResult["ticket"]>["items"] = [];
  for (const l of built.lines) {
    if (l.tracksInventory && (smap.get(l.variantId) ?? 0) < l.quantity)
      return { ok: false, conflict: true, error: `Sin stock suficiente para ${l.sku}` };
    goods += l.totalCents;
    orderItems.push({ variant_id: l.variantId, sku: l.sku, name: l.name, unit_price_cents: l.unitPriceCents, quantity: l.quantity, total_cents: l.totalCents, is_service: false });
    ticketItems.push({ name: l.name, sku: l.sku, quantity: l.quantity, total_cents: l.totalCents });
  }

  // Servicios (sin inventario).
  for (const s of services) {
    goods += s.amountCents;
    orderItems.push({ variant_id: null, sku: "SERVICIO", name: s.concept, unit_price_cents: s.amountCents, quantity: 1, total_cents: s.amountCents, is_service: true });
    ticketItems.push({ name: s.concept, sku: "SERVICIO", quantity: 1, total_cents: s.amountCents });
  }

  // Descuento (porcentaje o monto ya convertido a centavos), acotado a los bienes.
  const discountCents = Math.max(0, Math.min(input.discount?.cents ?? 0, goods));
  const net = goods - discountCents;

  // Precios con IVA incluido: se desglosa la base y el IVA contenido del neto.
  const base = Math.round(net / (1 + TAX_RATE));
  const tax = net - base;
  const total = net;

  // El desglose de pagos debe cuadrar con el total (montos netos por método).
  const payments = (input.payments ?? []).filter((p) => p.amountCents > 0);
  const paid = payments.reduce((s, p) => s + p.amountCents, 0);
  if (paid !== total) return { ok: false, error: "El pago no coincide con el total" };

  const customerId = input.customerId ?? null;

  // Validar pago con Rewards (cliente, tope y saldo) antes de crear la orden.
  const rewardsTotal = payments.filter((p) => p.method === "rewards").reduce((s, p) => s + p.amountCents, 0);
  if (rewardsTotal > 0) {
    if (!customerId) return { ok: false, error: "El pago con Rewards requiere un cliente" };
    const { data: capRow } = await db.from("app_settings").select("value").eq("key", "rewards_max_redeem_cents").maybeSingle();
    const cap = Number((capRow as { value: string } | null)?.value ?? "100000");
    if (rewardsTotal > cap) return { ok: false, error: `Máximo ${(cap / 100).toFixed(0)} en Rewards por compra` };
    const { data: rw } = await db.from("customer_rewards").select("balance_cents").eq("customer_id", customerId).maybeSingle();
    if (((rw as { balance_cents: number } | null)?.balance_cents ?? 0) < rewardsTotal) return { ok: false, error: "Saldo de Rewards insuficiente" };
  }

  // Validar el fiado (cliente, cuenta y límite) ANTES de crear la orden.
  const creditTotal = payments.filter((p) => p.method === "credit").reduce((s, p) => s + p.amountCents, 0);
  let creditAccountId: string | null = null;
  const forceCredit = Boolean(input.credit?.authorizedBy?.trim());
  if (creditTotal > 0) {
    if (!customerId) return { ok: false, error: "El fiado requiere un cliente" };
    const acc = await resolveCreditAccount(db, customerId);
    if (!acc.ok) return { ok: false, error: acc.error };
    const available = acc.limitCents - acc.balanceCents;
    if (creditTotal > available && !forceCredit) {
      return {
        ok: false,
        error: `Excede el límite de crédito · disponible ${(available / 100).toFixed(2)} — requiere autorización`,
      };
    }
    creditAccountId = acc.id;
  }

  // Orden POS completada.
  const { data: orderData, error: orderErr } = await db
    .from("orders")
    .insert({
      channel: "pos",
      status: "completed",
      customer_id: customerId,
      subtotal_cents: base,
      tax_cents: tax,
      total_cents: total,
      discount_cents: discountCents,
      notes: discountCents > 0 ? `Descuento ${input.discount?.concept ?? ""} — autorizó ${input.discount?.authorizedBy ?? ""}`.trim() : null,
      cash_session_id: input.sessionId,
      device_id: input.deviceId || null,
      created_by: staffId,
    })
    .select("id, order_number").single();
  if (orderErr || !orderData) return { ok: false, error: orderErr?.message ?? "No se pudo crear la venta" };
  const order = orderData as { id: string; order_number: string };

  await db.from("order_items").insert(orderItems.map((oi) => ({ ...oi, order_id: order.id })));

  if (discountCents > 0) {
    await db.from("audit_logs").insert({
      actor_id: staffId, action: "order.discount", entity_type: "orders", entity_id: order.id,
      after: { discount_cents: discountCents, authorized_by: input.discount?.authorizedBy ?? null, concept: input.discount?.concept ?? null },
    });
  }

  if (services.length) {
    await db.from("service_sales").insert(services.map((s) => ({
      order_id: order.id, concept: s.concept, description: s.description ?? null,
      amount_cents: s.amountCents, created_by: staffId,
    })));
  }

  // Cargo a la cuenta de crédito (sube el saldo del cliente y liga el cargo a la orden).
  if (creditTotal > 0 && creditAccountId) {
    const { error } = await db.rpc("charge_credit", {
      p_account: creditAccountId, p_order: order.id, p_amount: creditTotal,
      // Postgres no expresa nulabilidad en los parámetros de función, así que el
      // generador de tipos los emite no-nulos. Sin fecha y sin nota van NULL.
      p_due: (input.credit?.dueDate || null) as unknown as string,
      p_session: input.sessionId,
      p_by: staffId, p_force: forceCredit,
      p_notes: (input.credit?.notes || null) as unknown as string,
    });
    if (error) {
      await db.from("orders").delete().eq("id", order.id);
      return { ok: false, error: `Crédito: ${error.message}` };
    }
    if (forceCredit) {
      await db.from("audit_logs").insert({
        actor_id: staffId, action: "credit.limit_override", entity_type: "credit_accounts", entity_id: creditAccountId,
        after: { order_id: order.id, amount_cents: creditTotal, authorized_by: input.credit?.authorizedBy ?? null },
      });
    }
  }

  // Descuento de stock tienda. Si falla, revertir la orden para no dejar huérfanas.
  for (const it of input.items) {
    if (tracked.get(it.variantId) === false) continue; // sin control de inventario (bolsas, kits)
    const { error } = await db.rpc("decrement_stock", {
      p_variant: it.variantId, p_location_key: "tienda",
      p_qty: it.qty, p_ref_type: "order", p_ref_id: order.id,
    });
    if (error) {
      if (creditTotal > 0) await db.rpc("reverse_credit_charge", { p_order: order.id });
      await db.from("orders").delete().eq("id", order.id);
      const conflict = String(error.message).includes("STOCK_INSUFICIENTE");
      return { ok: false, conflict, error: `Stock: ${error.message}` };
    }
  }

  // Pagos: efectivo/tarjeta/transferencia van a caja; Rewards canjea saldo.
  // El fiado también deja movimiento (method 'credit') para que el corte lo reporte
  // como "fiado del turno" sin sumarlo a ningún esperado.
  for (const p of payments) {
    await db.from("payments").insert({ order_id: order.id, method: p.method, amount_cents: p.amountCents, status: "completed" });
    if (p.method === "rewards") {
      // Una venta con Rewards sin cliente ya se rechazó arriba.
      await db.rpc("redeem_rewards", { p_customer: customerId!, p_order: order.id, p_amount_cents: p.amountCents, p_channel: "pos" });
    } else {
      const { error } = await db.from("cash_movements").insert({
        session_id: input.sessionId, type: "sale", method: p.method, amount_cents: p.amountCents,
        reference_id: order.id, reference_type: "order", created_by: staffId,
      });
      // Sin este movimiento la venta no aparecería en el corte: hay que enterarse.
      // La orden ya está registrada, así que se avisa para NO volver a cobrarla.
      if (error) {
        return {
          ok: false,
          error: `La venta ${order.order_number} quedó registrada pero no se pudo anotar en caja (${error.message}). No la vuelvas a cobrar: avisa a administración.`,
        };
      }
    }
  }

  // (Rewards ya no es cashback: no se acumula saldo por compra.)

  // Alerta de inventario bajo en tienda física (no bloquea la venta si falla).
  await checkLowStockAfterSale(input.items.map((it) => ({ variantId: it.variantId, qty: it.qty })), "tienda", "Tienda física");

  return {
    ok: true,
    ticket: { orderNumber: order.order_number, items: ticketItems, subtotal: base, tax, total, discountCents, payments: payments.map((p) => ({ method: p.method, amount_cents: p.amountCents })) },
  };
}

// ── La venta por la base: pos_apply_sale (migración 0037) ───────────────────
//
// `applySale` de arriba son 12 idas y vueltas sin transacción, con compensación
// a mano, y tiene cuatro agujeros que ya pasan hoy (ver el encabezado de la
// 0037): stock que no se devuelve si truena la tercera línea, renglones que no
// se revisan, ventas fuera del corte, y ventas sin conexión duplicadas. La
// función de la base hace lo mismo en una sola transacción: o queda todo o no
// queda nada.
//
// EL INTERRUPTOR
// Cuál de los dos caminos cobra lo decide `app_settings.pos_venta_en_base`:
// 'on' para la base, cualquier otra cosa (o que no exista) para el camino de
// siempre. Vive en la base y no en una variable de entorno a propósito: así se
// enciende, y sobre todo se APAGA, sin desplegar nada. Si algo se ve raro en el
// corte, se apaga con un UPDATE y la siguiente venta ya va por el camino viejo.
// Los dos escriben exactamente las mismas filas.
//
// CON LA SESIÓN DE LA CAJERA, NO CON LA LLAVE DE SERVICIO
// La función se identifica con `auth.uid()` y empieza con `if not is_staff()`,
// que mira el claim `user_role` del JWT. La llave de servicio no trae usuario:
// con ella, TODA venta saldría "Sin permisos de personal". Así que ésta es la
// primera llamada del POS que viaja con el token de la propia cajera. Es lo
// mismo que hará Electron, en pequeño. No pierde nada de privilegio: la función
// es `security definer`, y los RPC de dinero que usa por dentro siguen cerrados
// para `authenticated` (0031).
const INTERRUPTOR_VENTA_EN_BASE = "pos_venta_en_base";

async function ventaEnBase(db: DB): Promise<boolean> {
  const { data } = await db
    .from("app_settings").select("value").eq("key", INTERRUPTOR_VENTA_EN_BASE).maybeSingle();
  return (data as { value: string } | null)?.value === "on";
}

type ResultadoEnBase = SaleResult & { conflict?: boolean; duplicate?: boolean; sessionMoved?: boolean };

// Un SQLSTATE son cinco caracteres. Si el error trae uno, lo lanzó la base, y
// una excepción en la base deshace la transacción entera: es seguro decir que
// no se cobró nada. Si no trae (se cayó la red, se agotó el tiempo), NO se sabe
// si la venta alcanzó a guardarse, y decir "no se cobró" invitaría a cobrar dos
// veces.
const ES_SQLSTATE = /^[0-9A-Z]{5}$/;

async function applySaleEnBase(
  input: SaleInput & { clientOpId?: string; createdAtIso?: string },
): Promise<ResultadoEnBase> {
  const payload = {
    session_id: input.sessionId,
    device_id: input.deviceId || null,
    client_op_id: input.clientOpId ?? null,
    created_at_iso: input.createdAtIso ?? null,
    items: input.items.map((i) => ({ variant_id: i.variantId, qty: i.qty })),
    services: (input.services ?? []).map((sv) => ({
      concept: sv.concept, description: sv.description ?? null, amount_cents: sv.amountCents,
    })),
    payments: input.payments.map((pg) => ({ method: pg.method, amount_cents: pg.amountCents })),
    customer_id: input.customerId ?? null,
    discount: input.discount?.cents
      ? { cents: input.discount.cents, authorized_by: input.discount.authorizedBy ?? null, concept: input.discount.concept ?? null }
      : null,
    credit: input.credit
      ? { due_date: input.credit.dueDate || null, authorized_by: input.credit.authorizedBy || null, notes: input.credit.notes || null }
      : null,
  };

  // Sin tipar, igual que el cliente de servicio: con los tipos de marcador de
  // posición de esta rama, `rpc` no sabe qué argumentos recibe. Con los tipos
  // reales de la base (PR #3) esto se tipa solo: `Args: { p: Json }`.
  const sesion = (await createSessionClient()) as unknown as DB;
  const { data, error } = await sesion.rpc("pos_apply_sale", { p: payload });

  if (error) {
    // TK001: existencias. TK000: un mensaje escrito para la cajera. 42501: sin
    // permiso. Los tres los lanzó la función y la venta no quedó.
    if (error.code === "TK001") return { ok: false, conflict: true, error: error.message };
    if (error.code === "TK000" || error.code === "42501") return { ok: false, error: error.message };
    console.error("[pos_apply_sale]", error);
    if (ES_SQLSTATE.test(error.code ?? "")) {
      return { ok: false, error: `No se pudo registrar la venta (${error.message}). No se cobró nada: inténtalo de nuevo.` };
    }
    return {
      ok: false,
      error: `No se pudo confirmar la venta (${error.message}). Revisa en el corte si quedó registrada antes de volver a cobrarla.`,
    };
  }

  const r = data as { ticket: NonNullable<SaleResult["ticket"]>; duplicate?: boolean; session_moved?: boolean };

  // Igual que el camino viejo: la alerta de inventario bajo sale de la red y no
  // tiene nada que hacer dentro de la transacción. Una venta repetida no movió
  // existencias, así que no avisa dos veces.
  if (!r.duplicate) {
    await checkLowStockAfterSale(input.items.map((it) => ({ variantId: it.variantId, qty: it.qty })), "tienda", "Tienda física");
  }

  return { ok: true, ticket: r.ticket, duplicate: Boolean(r.duplicate), sessionMoved: Boolean(r.session_moved) };
}

// Una venta guardada sin conexión, por la base. La idempotencia, el cambio al
// turno abierto de la misma caja y el apuntado en `sync_queue` los hace la
// función, dentro de su transacción; aquí queda lo que sale de la red (las
// notificaciones) y dejar constancia de lo que falló.
async function sincronizarEnBase(
  db: DB,
  deviceId: string,
  op: SyncOp,
): Promise<SyncResult["results"][number]> {
  // Lo que el camino VIEJO ya aplicó quedó como 'synced' sin decir qué orden
  // generó. La función no puede devolver ese ticket y se niega a cobrarlo otra
  // vez, con razón; pero para el POS eso ya está sincronizado, igual que antes.
  const { data: q } = await db
    .from("sync_queue").select("status")
    .eq("device_id", deviceId).eq("client_op_id", op.clientOpId).maybeSingle();
  if ((q as { status: string } | null)?.status === "synced") {
    return { clientOpId: op.clientOpId, status: "synced" };
  }

  const res = await applySaleEnBase({
    sessionId: op.sessionId, deviceId, clientOpId: op.clientOpId, createdAtIso: op.createdAtIso,
    items: op.items, services: op.services, payments: op.payments,
    customerId: op.customerId, discount: op.discount,
  });

  if (res.ok) {
    if (res.sessionMoved && !res.duplicate) {
      await db.from("notifications").insert({
        type: "sync_conflict",
        title: "Venta offline movida de turno",
        body: `La venta ${res.ticket?.orderNumber ?? ""} se guardó sin conexión en un turno que ya cerró; entró al turno abierto de esa misma caja.`.trim(),
        data: { client_op_id: op.clientOpId, device_id: deviceId, from_session: op.sessionId },
        target_role: "gerente",
      });
    }
    return { clientOpId: op.clientOpId, status: "synced", orderNumber: res.ticket?.orderNumber };
  }

  const sinTurno = /ya cerró y no hay otro abierto/.test(res.error ?? "");
  const status: "conflict" | "error" = res.conflict || sinTurno ? "conflict" : "error";

  // La función se deshizo completa, su apuntado en `sync_queue` incluido. Se
  // deja constancia aquí para que el gerente lo vea; la función sabe retomar un
  // renglón en 'error' o 'conflict' cuando la venta se reintente.
  await db.from("sync_queue").upsert(
    {
      device_id: deviceId, client_op_id: op.clientOpId, operation_type: "sale",
      payload: op, client_created_at: op.createdAtIso,
      status, error: res.error ?? null, processed_at: new Date().toISOString(),
    },
    { onConflict: "device_id,client_op_id" },
  );

  if (sinTurno) {
    await db.from("notifications").insert({
      type: "sync_conflict",
      title: "Venta offline sin turno",
      body: "Una venta guardada sin conexión no se pudo aplicar: su turno ya cerró y esa caja no tiene turno abierto. Abre la caja y vuelve a sincronizar.",
      data: { client_op_id: op.clientOpId, device_id: deviceId, session_id: op.sessionId },
      target_role: "gerente",
    });
  } else if (status === "conflict") {
    await db.from("notifications").insert({
      type: "sync_conflict",
      title: "Conflicto de sincronización",
      body: "Venta offline sin stock suficiente — requiere revisión manual",
      data: { client_op_id: op.clientOpId, device_id: deviceId, error: res.error },
      target_role: "gerente",
    });
  }

  return { clientOpId: op.clientOpId, status, error: res.error };
}

// Venta online inmediata.
export async function chargeSale(input: SaleInput): Promise<SaleResult> {
  const staff = await requireStaff();
  const db = createAdminClient();
  const res = (await ventaEnBase(db))
    ? await applySaleEnBase(input)
    : await applySale(db, staff.id, input);
  if (res.ok) revalidatePath("/pos");
  return { ok: res.ok, error: res.error, ticket: res.ticket };
}

// ── Sincronización de ventas offline (idempotente + conflictos) ─────────────
export type SyncOp = {
  clientOpId: string;
  sessionId: string;
  items: { variantId: string; qty: number }[];
  services?: ServiceInput[];
  payments: PaymentSplit[];
  customerId?: string;
  discount?: DiscountInput;
  createdAtIso: string;
};

export type SyncResult = {
  results: { clientOpId: string; status: "synced" | "conflict" | "error"; orderNumber?: string; error?: string }[];
};

// El turno al que debe entrar una venta que estuvo guardada sin red. Si el que
// traía congelado ya cerró, se manda al turno abierto de LA MISMA caja: el corte
// viejo ya se imprimió y se mandó por correo, no se puede tocar.
async function resolveSyncSession(
  db: DB,
  sessionId: string,
): Promise<{ id: string; moved: boolean } | null> {
  const { data } = await db
    .from("cash_sessions").select("id, status, register_id").eq("id", sessionId).maybeSingle();
  const sess = data as { id: string; status: string; register_id: string } | null;
  if (!sess) return null;
  if (sess.status === "open") return { id: sess.id, moved: false };

  const { data: openData } = await db
    .from("cash_sessions").select("id")
    .eq("register_id", sess.register_id).eq("status", "open").maybeSingle();
  const open = openData as { id: string } | null;
  return open ? { id: open.id, moved: true } : null;
}

export async function processSyncBatch(deviceId: string, ops: SyncOp[]): Promise<SyncResult> {
  const staff = await requireStaff();
  const db = createAdminClient();

  // Registrar el dispositivo (FK de sync_queue). Con ignoreDuplicates para no
  // pisar el nombre, la plataforma y la caja que dejó la apertura de turno.
  await db.from("devices").upsert(
    { id: deviceId, name: "POS", platform: "web", last_seen_at: new Date().toISOString() },
    { onConflict: "id", ignoreDuplicates: true },
  );
  await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("id", deviceId);

  const enBase = await ventaEnBase(db);

  const results: SyncResult["results"] = [];
  for (const op of ops) {
    if (enBase) {
      results.push(await sincronizarEnBase(db, deviceId, op));
      continue;
    }

    // Idempotencia: registrar en la cola; si ya está sincronizada, no reprocesar.
    await db.from("sync_queue").upsert(
      {
        device_id: deviceId, client_op_id: op.clientOpId, operation_type: "sale",
        payload: op, client_created_at: op.createdAtIso, status: "pending",
      },
      { onConflict: "device_id,client_op_id", ignoreDuplicates: true },
    );
    const { data: q } = await db
      .from("sync_queue").select("status")
      .eq("device_id", deviceId).eq("client_op_id", op.clientOpId).maybeSingle();
    if ((q as { status: string } | null)?.status === "synced") {
      results.push({ clientOpId: op.clientOpId, status: "synced" });
      continue;
    }

    const target = await resolveSyncSession(db, op.sessionId);
    if (!target) {
      await db.from("sync_queue")
        .update({ status: "conflict", error: "El turno ya cerró y su caja no tiene turno abierto", processed_at: new Date().toISOString() })
        .eq("device_id", deviceId).eq("client_op_id", op.clientOpId);
      await db.from("notifications").insert({
        type: "sync_conflict",
        title: "Venta offline sin turno",
        body: "Una venta guardada sin conexión no se pudo aplicar: su turno ya cerró y esa caja no tiene turno abierto. Abre la caja y vuelve a sincronizar.",
        data: { client_op_id: op.clientOpId, device_id: deviceId, session_id: op.sessionId },
        target_role: "gerente",
      });
      results.push({ clientOpId: op.clientOpId, status: "conflict", error: "El turno ya cerró y su caja no tiene turno abierto" });
      continue;
    }

    const res = await applySale(db, staff.id, {
      sessionId: target.id, deviceId, items: op.items, services: op.services,
      payments: op.payments, customerId: op.customerId, discount: op.discount,
    });
    const status: "synced" | "conflict" | "error" = res.ok ? "synced" : res.conflict ? "conflict" : "error";

    if (res.ok && target.moved) {
      await db.from("notifications").insert({
        type: "sync_conflict",
        title: "Venta offline movida de turno",
        body: `La venta ${res.ticket?.orderNumber ?? ""} se guardó sin conexión en un turno que ya cerró; entró al turno abierto de esa misma caja.`.trim(),
        data: { client_op_id: op.clientOpId, device_id: deviceId, from_session: op.sessionId, to_session: target.id },
        target_role: "gerente",
      });
    }

    await db.from("sync_queue")
      .update({ status, error: res.error ?? null, processed_at: new Date().toISOString() })
      .eq("device_id", deviceId).eq("client_op_id", op.clientOpId);

    if (status === "conflict") {
      await db.from("notifications").insert({
        type: "sync_conflict",
        title: "Conflicto de sincronización",
        body: `Venta offline sin stock suficiente — requiere revisión manual`,
        data: { client_op_id: op.clientOpId, device_id: deviceId, error: res.error },
        target_role: "gerente",
      });
    }
    results.push({ clientOpId: op.clientOpId, status, orderNumber: res.ticket?.orderNumber, error: res.error });
  }

  revalidatePath("/pos");
  return { results };
}

// ── Totales de la sesión (para el corte) ─────────────────────────────────────
// El cálculo vive en lib/cash.ts y la carga en lib/cash-report.ts (compartidos).
export async function getSessionTotals(sessionId: string): Promise<CashTotals> {
  await requireStaff();
  const db = createAdminClient();
  return loadSessionTotals(db, sessionId);
}

// ── Corte de caja ────────────────────────────────────────────────────────────
export async function closeSession(input: {
  sessionId: string;
  countedCashPesos: number;
  countedDebitPesos: number;
  countedCreditPesos: number;
  countedAmexPesos: number;
  countedTransferPesos: number;
  peopleServed?: number;
}): Promise<{
  ok: boolean; error?: string;
  summary?: { expectedCash: number; countedCash: number; difference: number };
  receipt?: ReceiptData;
}> {
  const staff = await requireStaff();
  const db = createAdminClient();

  const totals = await loadSessionTotals(db, input.sessionId);
  const countedCash = Math.round((input.countedCashPesos || 0) * 100);
  const countedDebit = Math.round((input.countedDebitPesos || 0) * 100);
  const countedCredit = Math.round((input.countedCreditPesos || 0) * 100);
  const countedAmex = Math.round((input.countedAmexPesos || 0) * 100);
  const countedTransfer = Math.round((input.countedTransferPesos || 0) * 100);
  const difference = countedCash - totals.expectedCash;
  const peopleServed = Math.max(0, Math.round(input.peopleServed || 0));

  const closedAt = new Date().toISOString();
  const { error } = await db.from("cash_sessions").update({
    status: "closed",
    counted_cash_cents: countedCash,
    counted_debit_cents: countedDebit,
    counted_credit_cents: countedCredit,
    counted_amex_cents: countedAmex,
    counted_card_cents: countedDebit + countedCredit + countedAmex, // total tarjeta (compat históricos)
    counted_transfer_cents: countedTransfer,
    expected_cash_cents: totals.expectedCash,
    difference_cents: difference,
    people_served: peopleServed,
    closed_at: closedAt,
    closed_by: staff.id,
  }).eq("id", input.sessionId);
  if (error) return { ok: false, error: error.message };

  await db.from("notifications").insert({
    type: "cash_cut",
    title: "Corte de caja",
    body: `Esperado efectivo $${(totals.expectedCash / 100).toFixed(2)} · contado $${(countedCash / 100).toFixed(2)} · diferencia $${(difference / 100).toFixed(2)}`,
    data: { session_id: input.sessionId, ...totals, countedCash, countedDebit, countedCredit, countedAmex, countedTransfer, difference },
    target_role: "admin",
  });

  // Un solo reporte alimenta el correo de administración y el ticket impreso.
  const report = await loadCashCutReport(db, input.sessionId);
  if (report) await notifyCashCut(report);

  revalidatePath("/pos");
  return {
    ok: true,
    summary: { expectedCash: totals.expectedCash, countedCash, difference },
    receipt: report ? buildCashCutReceipt(report) : undefined,
  };
}
