// La caja, hablando con la base con la sesión de la cajera.
//
// Fase 3 del plan (docs/separacion-pos-escritorio.md). Mismas firmas y mismas
// respuestas que las server actions de apps/web/app/pos/actions.ts y
// caja-actions.ts, para que los componentes del POS no se enteren de cuál
// camino tomó su llamada. La diferencia es de dónde sale el poder:
//
//   · Las server actions corren en Vercel con `service_role`, que se salta la
//     RLS. Cada operación es una función de Vercel que se cobra.
//   · Esto corre en el navegador (o en Electron) con el JWT de la cajera. Lo
//     que escribe dinero pasa por funciones `security definer` de la base
//     (`pos_apply_sale` 0037, `pos_open_session`… 0042), que revisan
//     `is_staff()` y sacan a la responsable de `auth.uid()`, nunca del cuerpo de
//     la llamada. Lo que sólo lee, lee con la RLS de siempre.
//
// Los correos de administración (corte, inventario bajo) no se pueden mandar
// desde aquí con Resend: la llave no baja a la tienda. Van por la Edge Function
// `notify`, con el mismo cuerpo que arma la web (admin-emails.ts).
//
// Sin `revalidatePath`: los componentes ya llaman `router.refresh()` después
// de cada operación, y en Electron el estado es de React.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { PaymentMethod } from "./payments";
import type { CashTotals } from "./cash";
import type { DocType, ReceiptData } from "./escpos";
import type { CashTendered } from "./receipt-layout";
import { loadCashCutReport, loadOpenSessions, loadSessionTotals, type OpenSession } from "./cash-report";
import { buildCashCutReceipt } from "./cash-receipt";
import { cashCutEmail, lowStockEmail, piezasQueBajaron, type AdminEmail } from "./admin-emails";
import {
  comprobanteAbonoApartado, comprobanteAbonoCredito, comprobanteApartado, comprobanteCambio, comprobanteEntrega,
} from "./pos-comprobantes";
import {
  enqueuePrintJob, printerStatus, type EnqueueInput, type EnqueueResult, type PrinterStatus,
} from "./print-queue";

type DB = SupabaseClient<Database>;

// ── Tipos: los mismos que las server actions ────────────────────────────────
export type SaleTicket = {
  orderNumber: string;
  items: { name: string; sku: string; quantity: number; total_cents: number }[];
  subtotal: number; tax: number; total: number;
  discountCents: number;
  payments: { method: string; amount_cents: number }[];
  // Lo arma la caja al cobrar (no viene de la base): efectivo recibido y cambio.
  cash?: CashTendered;
};
export type SaleResult = { ok: boolean; error?: string; ticket?: SaleTicket };

export type SaleInput = {
  sessionId: string;
  deviceId?: string;
  items: { variantId: string; qty: number }[];
  services?: { concept: string; description?: string; amountCents: number }[];
  payments: { method: PaymentMethod; amountCents: number }[];
  customerId?: string;
  discount?: { cents: number; authorizedBy?: string; concept?: string };
  credit?: { dueDate?: string; authorizedBy?: string; notes?: string };
  // Efectivo que dio el cliente (para la reimpresión). No entra a la venta: se
  // anota aparte, después de cobrar (anotarEfectivo).
  cash?: CashTendered;
};

export type Comprobante = {
  orderNumber: string;
  items: { name: string; quantity: number; total_cents: number }[];
  subtotal: number; tax: number; total: number; method: string;
  docType: DocType;
  attendedBy?: string;
};

export type CajaInfo = CashTotals & {
  thresholdCents: number;
  staff: { id: string; full_name: string }[];
};

type Simple = { ok: boolean; error?: string };
type ConComprobante = Simple & { comprobante?: Comprobante };

const pesos = (n: number) => Math.round((n || 0) * 100);

// ── Errores ──────────────────────────────────────────────────────────────────
// Si el error trae código, lo contestó el servidor: o la base (un SQLSTATE, y
// una excepción en la base deshace la transacción entera, así que es seguro
// decir que no quedó nada) o PostgREST (PGRST…, la llamada ni siquiera llegó a
// la base). Los de la base escritos para la cajera van tal cual: validación,
// existencias, guarda de caja, sin permiso.
//
// Si NO trae código, no hubo respuesta: se cayó la red. Ahí se LANZA, porque
// eso es lo que hace una server action cuando se cae la red, y la pantalla de
// cobro ya sabe qué hacer con eso (guardar la venta sin conexión). Devolver un
// error en lugar de lanzar cambiaría lo que ve la cajera según el camino.
const PARA_LA_CAJERA = new Set(["TK000", "TK001", "TK002", "42501"]);

type ErrorPg = { code?: string; message: string };

function mensaje(error: ErrorPg, que: string): string {
  if (!error.code) throw new Error(`Sin conexión con la base: ${error.message}`);
  if (PARA_LA_CAJERA.has(error.code)) return error.message;
  return `No se pudo ${que} (${error.message}). No quedó nada registrado: inténtalo de nuevo.`;
}

// Las funciones de la 0042 todavía no están en los tipos generados hasta que la
// migración se aplique y se regeneren. Mientras, se llaman por aquí.
async function rpc(db: DB, fn: string, p: unknown): Promise<{ data: unknown; error: ErrorPg | null }> {
  const call = db.rpc as unknown as (f: string, a: { p: unknown }) => Promise<{ data: unknown; error: ErrorPg | null }>;
  return call.call(db, fn, { p });
}

// Quién está en la caja, para el "Atendió" de los comprobantes. Lo dice la
// sesión, no la pantalla.
async function nombreDeQuienAtiende(db: DB): Promise<string | undefined> {
  const { data: u } = await db.auth.getUser();
  if (!u.user) return undefined;
  const { data } = await db.from("profiles").select("full_name").eq("id", u.user.id).maybeSingle();
  return (data as { full_name: string | null } | null)?.full_name ?? undefined;
}

// Un aviso a administración que no debe detener a la cajera: si el correo no
// sale, la operación ya quedó.
async function avisarAdmin(db: DB, correo: AdminEmail): Promise<void> {
  try {
    const { error } = await db.functions.invoke("notify", {
      body: { template: "admin_alert", data: correo },
    });
    if (error) console.warn("[pos-client] no salió el correo a administración:", error.message);
  } catch (e) {
    console.warn("[pos-client] no salió el correo a administración:", e);
  }
}

async function ajuste(db: DB, key: string): Promise<string | null> {
  const { data } = await db.from("app_settings").select("value").eq("key", key).maybeSingle();
  return (data as { value: string } | null)?.value ?? null;
}

// ── Venta ────────────────────────────────────────────────────────────────────
export async function chargeSale(db: DB, input: SaleInput): Promise<SaleResult> {
  const payload = {
    session_id: input.sessionId,
    device_id: input.deviceId || null,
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

  const { data, error } = await rpc(db, "pos_apply_sale", payload);
  if (error) return { ok: false, error: mensaje(error, "registrar la venta") };

  const r = data as { ticket: SaleTicket };
  // La alerta de inventario bajo sale de la red: no detiene el ticket.
  void avisarInventarioBajo(db, input.items);
  void anotarEfectivo(db, r.ticket?.orderNumber, input.cash);
  return { ok: true, ticket: r.ticket };
}

// Guarda con la venta el efectivo recibido, los billetes y el cambio (0049),
// para que la reimpresión los traiga. Es informativo: si falla, la venta y el
// ticket ya quedaron; sólo la reimpresión saldrá sin el cambio.
async function anotarEfectivo(db: DB, folio: string | undefined, cash: CashTendered | undefined): Promise<void> {
  if (!folio || !cash || cash.received <= 0) return;
  try {
    const { error } = await rpc(db, "pos_sale_cash", {
      order_number: folio, received_cents: cash.received, bills: cash.bills?.length ? cash.bills : null,
    });
    if (error) console.warn("[pos-client] no se anotó el efectivo recibido:", error.message);
  } catch (e) {
    console.warn("[pos-client] no se anotó el efectivo recibido:", e);
  }
}

async function avisarInventarioBajo(db: DB, items: { variantId: string; qty: number }[]): Promise<void> {
  try {
    if (!items.length) return;
    const threshold = parseInt((await ajuste(db, "low_stock_threshold")) ?? "5", 10) || 5;
    const { data: loc } = await db.from("inventory_locations").select("id").eq("key", "tienda").maybeSingle();
    if (!loc) return;
    const ids = [...new Set(items.map((e) => e.variantId))];
    const [{ data: levels }, { data: vinfo }] = await Promise.all([
      db.from("stock_levels").select("variant_id, quantity, reserved")
        .eq("location_id", (loc as { id: string }).id).in("variant_id", ids),
      db.from("product_variants").select("id, sku, products(name, track_inventory)").in("id", ids),
    ]);
    const low = piezasQueBajaron(
      items,
      (levels as unknown as { variant_id: string; quantity: number; reserved: number }[]) ?? [],
      (vinfo as unknown as Parameters<typeof piezasQueBajaron>[2]) ?? [],
      threshold,
    );
    if (low.length) await avisarAdmin(db, lowStockEmail(low, threshold, "Tienda física"));
  } catch (e) {
    console.warn("[pos-client] no se pudo revisar el inventario bajo:", e);
  }
}

// ── Turno ────────────────────────────────────────────────────────────────────
export async function openSession(db: DB, input: {
  registerId: string;
  openingFloatPesos: number;
  deviceId?: string;
  deviceName?: string;
  platform?: string;
}): Promise<Simple> {
  if (!input.registerId) return { ok: false, error: "Este equipo no tiene caja asignada" };
  const { error } = await rpc(db, "pos_open_session", {
    register_id: input.registerId,
    opening_float_cents: pesos(input.openingFloatPesos),
    device_id: input.deviceId || null,
    device_name: input.deviceName || null,
    platform: input.platform || null,
  });
  if (error) return { ok: false, error: mensaje(error, "abrir el turno") };
  return { ok: true };
}

export async function getSessionTotals(db: DB, sessionId: string): Promise<CashTotals> {
  return loadSessionTotals(db, sessionId);
}

export async function getCajaInfo(db: DB, sessionId: string): Promise<CajaInfo> {
  const [totals, umbral, { data: staff }] = await Promise.all([
    loadSessionTotals(db, sessionId),
    ajuste(db, "cash_drop_threshold_cents"),
    db.from("profiles").select("id, full_name").eq("is_active", true).is("deleted_at", null).order("full_name"),
  ]);
  return {
    ...totals,
    thresholdCents: Number(umbral ?? "0"),
    staff: (staff as unknown as { id: string; full_name: string }[]) ?? [],
  };
}

// ── Resguardo, gasto/ingreso, precorte ───────────────────────────────────────
export async function createCashDrop(db: DB, input: {
  sessionId: string; amountPesos: number; notes?: string;
}): Promise<ConComprobante> {
  const amount = pesos(input.amountPesos);
  if (amount <= 0) return { ok: false, error: "Importe inválido" };
  const { error } = await rpc(db, "pos_cash_drop", {
    session_id: input.sessionId, amount_cents: amount, notes: input.notes || null,
  });
  if (error) return { ok: false, error: mensaje(error, "registrar el resguardo") };
  return {
    ok: true,
    comprobante: {
      orderNumber: "RESGUARDO", docType: "resguardo", attendedBy: await nombreDeQuienAtiende(db),
      items: [{ name: "Efectivo a caja fuerte", quantity: 1, total_cents: amount }],
      subtotal: amount, tax: 0, total: amount, method: "-",
    },
  };
}

export async function registerCashEntry(db: DB, input: {
  sessionId: string;
  kind: "gasto" | "ingreso";
  concept: string;
  amountPesos: number;
}): Promise<ConComprobante> {
  const amount = pesos(input.amountPesos);
  if (amount <= 0) return { ok: false, error: "Importe inválido" };
  const concept = input.concept.trim();
  if (!concept) {
    return { ok: false, error: input.kind === "gasto" ? "Escribe en qué se gastó" : "Escribe por qué entró el dinero" };
  }
  const { error } = await rpc(db, "pos_cash_entry", {
    session_id: input.sessionId, kind: input.kind, concept, amount_cents: amount,
  });
  if (error) return { ok: false, error: mensaje(error, input.kind === "gasto" ? "anotar el gasto" : "anotar el ingreso") };
  return {
    ok: true,
    comprobante: {
      orderNumber: input.kind === "gasto" ? "GASTO" : "INGRESO",
      docType: input.kind,
      attendedBy: await nombreDeQuienAtiende(db),
      items: [{ name: concept, quantity: 1, total_cents: amount }],
      subtotal: amount, tax: 0, total: amount, method: "cash",
    },
  };
}

export async function precut(db: DB, input: {
  sessionId: string; cashPesos: number; debitPesos: number; creditPesos: number;
  amexPesos: number; transferPesos: number; newCashierId?: string;
}): Promise<ConComprobante> {
  const cash = pesos(input.cashPesos), debit = pesos(input.debitPesos), credit = pesos(input.creditPesos);
  const amex = pesos(input.amexPesos), transfer = pesos(input.transferPesos);
  // El nombre se toma ANTES: si el precorte entrega el turno, quien firma el
  // comprobante es quien lo entregó, igual que en la server action.
  const attendedBy = await nombreDeQuienAtiende(db);
  const { error } = await rpc(db, "pos_precut", {
    session_id: input.sessionId, cash_cents: cash, debit_cents: debit, credit_cents: credit,
    amex_cents: amex, transfer_cents: transfer, new_cashier_id: input.newCashierId || null,
  });
  if (error) return { ok: false, error: mensaje(error, "registrar el precorte") };
  const total = cash + debit + credit + amex + transfer;
  return {
    ok: true,
    comprobante: {
      orderNumber: "PRECORTE", docType: "precorte", attendedBy,
      items: [
        { name: "Efectivo", quantity: 1, total_cents: cash },
        { name: "Débito", quantity: 1, total_cents: debit },
        { name: "Crédito", quantity: 1, total_cents: credit },
        { name: "American Express", quantity: 1, total_cents: amex },
        { name: "Transferencias", quantity: 1, total_cents: transfer },
      ],
      subtotal: total, tax: 0, total, method: "-",
    },
  };
}

// ── Corte ────────────────────────────────────────────────────────────────────
export async function closeSession(db: DB, input: {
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
  const { data, error } = await rpc(db, "pos_close_session", {
    session_id: input.sessionId,
    counted_cash_cents: pesos(input.countedCashPesos),
    counted_debit_cents: pesos(input.countedDebitPesos),
    counted_credit_cents: pesos(input.countedCreditPesos),
    counted_amex_cents: pesos(input.countedAmexPesos),
    counted_transfer_cents: pesos(input.countedTransferPesos),
    people_served: Math.max(0, Math.round(input.peopleServed || 0)),
  });
  if (error) return { ok: false, error: mensaje(error, "cerrar el turno") };
  const r = data as { expected_cash: number; counted_cash: number; difference: number };

  // Un solo reporte alimenta el correo y el ticket, como en la web. Si falla la
  // lectura, el corte ya quedó: se devuelve sin ticket, no como error.
  const report = await loadCashCutReport(db, input.sessionId).catch(() => null);
  if (report) void avisarAdmin(db, cashCutEmail(report));

  return {
    ok: true,
    summary: { expectedCash: r.expected_cash, countedCash: r.counted_cash, difference: r.difference },
    receipt: report ? buildCashCutReceipt(report) : undefined,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// Apartados, fiado y cambios (migración 0043). Los comprobantes salen de
// ./pos-comprobantes, los mismos que arman las server actions.
// ═════════════════════════════════════════════════════════════════════════════
type MetodoAbono = "cash" | "debit" | "credit_card" | "amex" | "transfer";
type Linea = { name: string; quantity: number; total_cents: number };

export type AbonoResult = {
  ok: boolean;
  error?: string;
  appliedCents?: number;
  remainingCents?: number;
  comprobante?: ReceiptData;
};

export async function createLayawayFromCart(db: DB, input: {
  sessionId: string;
  customerId: string;
  items: { variantId: string; qty: number }[];
  anticipoCents: number;
  method: MetodoAbono;
  dueDate?: string;
}): Promise<{ ok: boolean; error?: string; layawayId?: string; comprobante?: ReceiptData }> {
  const attendedBy = await nombreDeQuienAtiende(db);
  const { data, error } = await rpc(db, "pos_layaway_create", {
    session_id: input.sessionId,
    customer_id: input.customerId,
    items: input.items.map((i) => ({ variant_id: i.variantId, qty: i.qty })),
    anticipo_cents: input.anticipoCents,
    method: input.method,
    due_date: input.dueDate || null,
  });
  if (error) return { ok: false, error: mensaje(error, "registrar el apartado") };

  const r = data as {
    layaway_id: string; folio: string; created_at: string; total: number; anticipo: number;
    lines: Linea[]; customer: { full_name: string; phone: string | null } | null;
  };
  return {
    ok: true,
    layawayId: r.layaway_id,
    comprobante: comprobanteApartado({
      folio: r.folio, createdAt: r.created_at, lines: r.lines, total: r.total, anticipo: r.anticipo,
      method: input.method, dueDate: input.dueDate, attendedBy,
      customerName: r.customer?.full_name ?? "—", customerPhone: r.customer?.phone,
    }),
  };
}

export async function addLayawayPayment(db: DB, input: {
  sessionId: string; layawayId: string; amountCents: number; method: MetodoAbono;
}): Promise<AbonoResult> {
  const attendedBy = await nombreDeQuienAtiende(db);
  const { data, error } = await rpc(db, "pos_layaway_payment", {
    session_id: input.sessionId, layaway_id: input.layawayId,
    amount_cents: input.amountCents, method: input.method,
  });
  if (error) return { ok: false, error: mensaje(error, "registrar el abono") };

  const r = data as {
    applied: number; remaining: number; folio: string; total: number; paid: number;
    due_date: string | null; customer: string;
  };
  return {
    ok: true,
    appliedCents: r.applied,
    remainingCents: r.remaining,
    comprobante: comprobanteAbonoApartado({
      folio: r.folio, applied: r.applied, method: input.method, customerName: r.customer,
      total: r.total, paid: r.paid, remaining: r.remaining, dueDate: r.due_date, attendedBy,
    }),
  };
}

export async function convertLayaway(db: DB, input: {
  sessionId: string; layawayId: string;
}): Promise<{ ok: boolean; error?: string; comprobante?: ReceiptData }> {
  const attendedBy = await nombreDeQuienAtiende(db);
  const { data, error } = await rpc(db, "pos_layaway_convert", {
    session_id: input.sessionId, layaway_id: input.layawayId,
  });
  if (error) return { ok: false, error: mensaje(error, "entregar el apartado") };

  const r = data as { order_number: string; subtotal: number; tax: number; total: number; lines: Linea[] };
  return {
    ok: true,
    comprobante: comprobanteEntrega({
      orderNumber: r.order_number, lines: r.lines, subtotal: r.subtotal, tax: r.tax, total: r.total, attendedBy,
    }),
  };
}

export async function createCreditAccount(db: DB, input: {
  customerId: string; limitPesos: number;
}): Promise<Simple> {
  const { error } = await rpc(db, "pos_credit_account_create", {
    customer_id: input.customerId, limit_cents: pesos(input.limitPesos),
  });
  if (error) return { ok: false, error: mensaje(error, "abrir la cuenta") };
  return { ok: true };
}

export async function addCreditPayment(db: DB, input: {
  sessionId: string; accountId: string; amountCents: number; method: MetodoAbono;
}): Promise<AbonoResult> {
  const attendedBy = await nombreDeQuienAtiende(db);
  const { data, error } = await rpc(db, "pos_credit_payment", {
    session_id: input.sessionId, account_id: input.accountId,
    amount_cents: input.amountCents, method: input.method,
  });
  if (error) return { ok: false, error: mensaje(error, "registrar el abono") };

  const r = data as { applied: number; remaining: number; limit: number; customer: string };
  return {
    ok: true,
    appliedCents: r.applied,
    remainingCents: r.remaining,
    comprobante: comprobanteAbonoCredito({
      accountId: input.accountId, applied: r.applied, method: input.method, customerName: r.customer,
      limit: r.limit, balance: r.remaining, attendedBy,
    }),
  };
}

export async function registerExchange(db: DB, input: {
  sessionId: string; returnVariantId: string; newVariantId: string; qty: number; reason: string; method: MetodoAbono;
}): Promise<{ ok: boolean; error?: string; difference?: number; comprobante?: Comprobante }> {
  const attendedBy = await nombreDeQuienAtiende(db);
  const { data, error } = await rpc(db, "pos_register_exchange", {
    session_id: input.sessionId, return_variant_id: input.returnVariantId,
    new_variant_id: input.newVariantId, qty: input.qty, reason: input.reason, method: input.method,
  });
  if (error) return { ok: false, error: mensaje(error, "registrar el cambio") };

  const difference = (data as { difference: number }).difference;
  return { ok: true, difference, comprobante: comprobanteCambio(difference, input.method, attendedBy) };
}

// ═════════════════════════════════════════════════════════════════════════════
// Cola de ventas sin conexión
// ═════════════════════════════════════════════════════════════════════════════
// La función de la venta hace la idempotencia (sync_queue), el cambio al turno
// abierto de la misma caja y su propio apuntado. Lo que pasa DESPUÉS de que se
// deshizo —dejar constancia del conflicto y avisar al gerente— lo hace
// `pos_sync_aviso`, porque `notifications` no se escribe desde la caja.
export type SyncOp = {
  clientOpId: string;
  sessionId: string;
  items: { variantId: string; qty: number }[];
  services?: SaleInput["services"];
  payments: SaleInput["payments"];
  customerId?: string;
  discount?: SaleInput["discount"];
  createdAtIso: string;
  cash?: CashTendered;
};

export type SyncResult = {
  results: { clientOpId: string; status: "synced" | "conflict" | "error"; orderNumber?: string; error?: string }[];
};

export async function processSyncBatch(db: DB, deviceId: string, ops: SyncOp[]): Promise<SyncResult> {
  // Si se cae la red a media cola, `mensaje` lanza y lo que falta se queda
  // pendiente en el equipo, igual que con la server action.
  const results: SyncResult["results"] = [];
  for (const op of ops) {
    // Lo que el camino viejo ya aplicó quedó 'synced' sin su ticket: la función
    // se negaría a cobrarlo otra vez, y para el POS ya está sincronizado.
    const { data: q } = await db
      .from("sync_queue").select("status")
      .eq("device_id", deviceId).eq("client_op_id", op.clientOpId).maybeSingle();
    if ((q as { status: string } | null)?.status === "synced") {
      results.push({ clientOpId: op.clientOpId, status: "synced" });
      continue;
    }

    const { data, error } = await rpc(db, "pos_apply_sale", {
      session_id: op.sessionId,
      device_id: deviceId,
      client_op_id: op.clientOpId,
      created_at_iso: op.createdAtIso,
      items: op.items.map((i) => ({ variant_id: i.variantId, qty: i.qty })),
      services: (op.services ?? []).map((sv) => ({
        concept: sv.concept, description: sv.description ?? null, amount_cents: sv.amountCents,
      })),
      payments: op.payments.map((pg) => ({ method: pg.method, amount_cents: pg.amountCents })),
      customer_id: op.customerId ?? null,
      discount: op.discount?.cents
        ? { cents: op.discount.cents, authorized_by: op.discount.authorizedBy ?? null, concept: op.discount.concept ?? null }
        : null,
      credit: null,
    });

    const aviso = (kind: "movida" | "sin_turno" | "stock" | "error", extra: Record<string, unknown> = {}) =>
      rpc(db, "pos_sync_aviso", {
        device_id: deviceId, client_op_id: op.clientOpId, kind, session_id: op.sessionId,
        payload: op, created_at_iso: op.createdAtIso, ...extra,
      });

    if (!error) {
      const r = data as { ticket: SaleTicket; duplicate?: boolean; session_moved?: boolean };
      if (r.session_moved && !r.duplicate) await aviso("movida", { order_number: r.ticket?.orderNumber });
      if (!r.duplicate) void avisarInventarioBajo(db, op.items);
      // También en un duplicado: si la primera vez se cayó la red antes de
      // anotarlo, ésta es la segunda oportunidad (la base sólo lo guarda una vez).
      void anotarEfectivo(db, r.ticket?.orderNumber, op.cash);
      results.push({ clientOpId: op.clientOpId, status: "synced", orderNumber: r.ticket?.orderNumber });
      continue;
    }

    const texto = mensaje(error, "registrar la venta"); // lanza si no hubo red
    const sinTurno = /ya cerró y no hay otro abierto/.test(error.message);
    const kind = sinTurno ? "sin_turno" : error.code === "TK001" ? "stock" : "error";
    await aviso(kind, { error: texto });
    results.push({ clientOpId: op.clientOpId, status: kind === "error" ? "error" : "conflict", error: texto });
  }
  return { results };
}

// ═════════════════════════════════════════════════════════════════════════════
// Clientes e impresión: no necesitan función en la base, la RLS ya deja al
// personal leer y escribir esas tablas. La lógica es la misma de las server
// actions (core/pos-customers y core/print-queue).
// ═════════════════════════════════════════════════════════════════════════════
export { searchPosCustomers as searchCustomers, createPosCustomerIn as createPosCustomer } from "./pos-customers";
export { loadAccountsData as getAccountsData } from "./pos-accounts";

export async function getPrinterStatus(db: DB, registerId: string | null): Promise<PrinterStatus> {
  return printerStatus(db, registerId);
}

export async function enqueuePrint(db: DB, registerId: string | null, input: EnqueueInput): Promise<EnqueueResult> {
  const { data: u } = await db.auth.getUser();
  if (!u.user) return { ok: false, reason: "error", error: "Sin sesión" };
  return enqueuePrintJob(db, { registerId, staffId: u.user.id }, input);
}

// Quién abrió el turno que se va a cerrar (pantalla de corte). Sólo lecturas.
export async function getOpenSessionInfo(db: DB, sessionId: string): Promise<OpenSession | null> {
  const all = await loadOpenSessions(db);
  return all.find((s) => s.id === sessionId) ?? null;
}

// ═════════════════════════════════════════════════════════════════════════════
// Checador de asistencia
// ═════════════════════════════════════════════════════════════════════════════
// El PIN se verifica en la Edge Function `attendance` (scrypt, con la llave de
// servicio; `attendance_*` no tiene políticas a propósito). Verificado el 9 dic
// 2026 que su scrypt da lo mismo que el de Node, así que los PIN guardados sirven.
// La respuesta tiene la misma forma que la de la server action.
export type PunchResult =
  | { ok: true; kind: "in" | "out"; name: string; at: string; workedMin?: number }
  | { ok: false; error: string };

export async function punch(
  db: DB,
  registerId: string | null,
  input: { code: string; pin: string; deviceId?: string },
): Promise<PunchResult> {
  const { data, error } = await db.functions.invoke("attendance", {
    body: { op: "punch", code: input.code, pin: input.pin, deviceId: input.deviceId || null, registerId },
  });
  if (!error) return data as PunchResult;

  // Contestó la función con un error (403, 500): su cuerpo trae el mensaje.
  const respuesta = (error as { context?: Response }).context;
  if (respuesta && typeof respuesta.json === "function") {
    const cuerpo = await respuesta.json().catch(() => null) as PunchResult | null;
    if (cuerpo && cuerpo.ok === false) return cuerpo;
    return { ok: false, error: "No se pudo registrar. Inténtalo de nuevo." };
  }
  // No hubo respuesta: se cayó la red. Igual que una server action, se lanza.
  throw new Error(`Sin conexión con el checador: ${error.message}`);
}
