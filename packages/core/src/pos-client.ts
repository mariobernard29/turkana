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
import { loadCashCutReport, loadSessionTotals } from "./cash-report";
import { buildCashCutReceipt } from "./cash-receipt";
import { cashCutEmail, lowStockEmail, piezasQueBajaron, type AdminEmail } from "./admin-emails";

type DB = SupabaseClient<Database>;

// ── Tipos: los mismos que las server actions ────────────────────────────────
export type SaleTicket = {
  orderNumber: string;
  items: { name: string; sku: string; quantity: number; total_cents: number }[];
  subtotal: number; tax: number; total: number;
  discountCents: number;
  payments: { method: string; amount_cents: number }[];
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
  return { ok: true, ticket: r.ticket };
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
