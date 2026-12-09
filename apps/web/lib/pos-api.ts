// Por dónde habla la caja con la base: el interruptor de la Fase 3.
//
// Sin la bandera (o con cualquier valor que no sea "1"), cada llamada va a la
// server action de siempre, en Vercel, con la llave de servicio. Con
// NEXT_PUBLIC_POS_RPC=1 va por @turkana/core/pos-client: desde el navegador,
// con el JWT de la cajera, a las funciones de la base. Los componentes importan
// de aquí y no se enteran de cuál camino tomó su llamada.
//
// Es una variable NEXT_PUBLIC_, así que queda fija en cada despliegue. Eso es a
// propósito: se enciende primero en un despliegue de vista previa, luego un día
// sólo en el iPad, luego en todo (docs/separacion-pos-escritorio.md, F3), y
// volver atrás es volver a desplegar sin ella, de un clic en Vercel.
//
// ANTES DE ENCENDERLA: las migraciones 0042 (caja) y 0043 (apartados, fiado,
// cambios y avisos de la cola sin conexión) tienen que estar aplicadas. Sin
// ellas esas llamadas responderían "función no encontrada".
//
// Con la bandera cambia de camino todo el POS, el checador incluido. Lo único que
// sigue siempre por server action es elegir y olvidar caja: escriben la cookie
// que lee el servidor al armar /pos.
import * as acciones from "@/app/pos/actions";
import * as caja from "@/app/pos/caja-actions";
import * as cuentas from "@/app/pos/account-actions";
import * as clientes from "@/app/pos/customer-actions";
import * as impresion from "@/app/pos/print-actions";
import * as corte from "@/app/pos/corte-actions";
import * as asistencia from "@/app/pos/attendance-actions";
import * as cliente from "@turkana/core/pos-client";
import { createClient } from "@/lib/supabase/client";
import { getRegisterId } from "@/lib/offline/device";
import { REGISTER_COOKIE } from "@/lib/pos-register";

export const POS_RPC = process.env.NEXT_PUBLIC_POS_RPC === "1";

// El cliente de navegador de @supabase/ssr y el `SupabaseClient<Database>`
// que espera core son el mismo objeto, pero sus genéricos no coinciden entre
// versiones (@supabase/ssr añade un tercer parámetro de esquema). Se ajusta aquí,
// en un solo lugar.
type Sesion = Parameters<typeof cliente.chargeSale>[0];
let db: Sesion | null = null;
const sesion = (): Sesion => (db ??= createClient() as unknown as Sesion);

export type { SaleResult, CajaInfo, Comprobante, AbonoResult, SyncOp, SyncResult } from "@turkana/core/pos-client";
export type { AccountsData } from "@turkana/core/pos-accounts";
export type { PunchResult } from "@turkana/core/pos-client";
export type { PosCustomer } from "@turkana/core/pos-customers";
export type { PrinterStatus, EnqueueResult } from "@turkana/core/print-queue";

// Qué caja es este equipo. La server action lo lee de la cookie; aquí, de su
// espejo en localStorage, y si no está, de la misma cookie.
function cajaDelEquipo(): string | null {
  const espejo = getRegisterId();
  if (espejo) return espejo;
  if (typeof document === "undefined") return null;
  const m = document.cookie.match(new RegExp(`(?:^|; )${REGISTER_COOKIE}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

export const chargeSale = (input: Parameters<typeof acciones.chargeSale>[0]) =>
  POS_RPC ? cliente.chargeSale(sesion(), input) : acciones.chargeSale(input);

export const openSession = (input: Parameters<typeof acciones.openSession>[0]) =>
  POS_RPC ? cliente.openSession(sesion(), input) : acciones.openSession(input);

export const getSessionTotals = (sessionId: string) =>
  POS_RPC ? cliente.getSessionTotals(sesion(), sessionId) : acciones.getSessionTotals(sessionId);

export const closeSession = (input: Parameters<typeof acciones.closeSession>[0]) =>
  POS_RPC ? cliente.closeSession(sesion(), input) : acciones.closeSession(input);

export const getCajaInfo = (sessionId: string) =>
  POS_RPC ? cliente.getCajaInfo(sesion(), sessionId) : caja.getCajaInfo(sessionId);

export const createCashDrop = (input: Parameters<typeof caja.createCashDrop>[0]) =>
  POS_RPC ? cliente.createCashDrop(sesion(), input) : caja.createCashDrop(input);

export const registerCashEntry = (input: Parameters<typeof caja.registerCashEntry>[0]) =>
  POS_RPC ? cliente.registerCashEntry(sesion(), input) : caja.registerCashEntry(input);

export const precut = (input: Parameters<typeof caja.precut>[0]) =>
  POS_RPC ? cliente.precut(sesion(), input) : caja.precut(input);

// ── Apartados y fiado (0043) ────────────────────────────────────────────────
export const createLayawayFromCart = (input: Parameters<typeof cuentas.createLayawayFromCart>[0]) =>
  POS_RPC ? cliente.createLayawayFromCart(sesion(), input) : cuentas.createLayawayFromCart(input);

export const addLayawayPayment = (input: Parameters<typeof cuentas.addLayawayPayment>[0]) =>
  POS_RPC ? cliente.addLayawayPayment(sesion(), input) : cuentas.addLayawayPayment(input);

export const convertLayaway = (input: Parameters<typeof cuentas.convertLayaway>[0]) =>
  POS_RPC ? cliente.convertLayaway(sesion(), input) : cuentas.convertLayaway(input);

export const createCreditAccount = (input: Parameters<typeof cuentas.createCreditAccount>[0]) =>
  POS_RPC ? cliente.createCreditAccount(sesion(), input) : cuentas.createCreditAccount(input);

export const addCreditPayment = (input: Parameters<typeof cuentas.addCreditPayment>[0]) =>
  POS_RPC ? cliente.addCreditPayment(sesion(), input) : cuentas.addCreditPayment(input);

export const getAccountsData = (q?: string) =>
  POS_RPC ? cliente.getAccountsData(sesion(), q) : cuentas.getAccountsData(q);

// ── Cambios (0043) ──────────────────────────────────────────────────────────
export const registerExchange = (input: Parameters<typeof caja.registerExchange>[0]) =>
  POS_RPC ? cliente.registerExchange(sesion(), input) : caja.registerExchange(input);

// ── Cola de ventas sin conexión (0037 + 0043) ───────────────────────────────
export const processSyncBatch = (deviceId: string, ops: Parameters<typeof acciones.processSyncBatch>[1]) =>
  POS_RPC ? cliente.processSyncBatch(sesion(), deviceId, ops) : acciones.processSyncBatch(deviceId, ops);

// ── Clientes (sólo RLS) ─────────────────────────────────────────────────────
export const searchCustomers = (q: string) =>
  POS_RPC ? cliente.searchCustomers(sesion(), q) : clientes.searchCustomers(q);

export const createPosCustomer = (input: Parameters<typeof clientes.createPosCustomer>[0]) =>
  POS_RPC ? cliente.createPosCustomer(sesion(), input) : clientes.createPosCustomer(input);

// ── Impresión (sólo RLS) ────────────────────────────────────────────────────
export const getPrinterStatus = () =>
  POS_RPC ? cliente.getPrinterStatus(sesion(), cajaDelEquipo()) : impresion.getPrinterStatus();

export const enqueuePrint = (input: Parameters<typeof impresion.enqueuePrint>[0]) =>
  POS_RPC ? cliente.enqueuePrint(sesion(), cajaDelEquipo(), input) : impresion.enqueuePrint(input);

// ── Pantalla de corte (sólo lecturas) ───────────────────────────────────────
export const getOpenSessionInfo = (sessionId: string) =>
  POS_RPC ? cliente.getOpenSessionInfo(sesion(), sessionId) : corte.getOpenSessionInfo(sessionId);

// ── Qué caja es este equipo (siempre server action: escriben la cookie) ────
export const selectRegister = (registerId: string) => acciones.selectRegister(registerId);
export const forgetRegister = () => acciones.forgetRegister();

// ── Checador (Edge Function `attendance`) ───────────────────────────────────
export const punch = (input: Parameters<typeof asistencia.punch>[0]) =>
  POS_RPC ? cliente.punch(sesion(), cajaDelEquipo(), input) : asistencia.punch(input);
