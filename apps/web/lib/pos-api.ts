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
// ANTES DE ENCENDERLA: la migración 0042 (supabase/migrations/0042_pos_caja.sql)
// tiene que estar aplicada. Sin ella, abrir turno, resguardo, gasto, precorte y
// corte responderían "función no encontrada".
//
// Lo que todavía NO cambia de camino con la bandera: apartados, fiado y sus
// abonos, devoluciones y cambios, clientes, impresión, asistencia y la cola de
// ventas sin conexión. Siguen por sus server actions hasta que tengan su función
// en la base.
import * as acciones from "@/app/pos/actions";
import * as caja from "@/app/pos/caja-actions";
import * as cliente from "@turkana/core/pos-client";
import { createClient } from "@/lib/supabase/client";

export const POS_RPC = process.env.NEXT_PUBLIC_POS_RPC === "1";

// El cliente de navegador de @supabase/ssr y el `SupabaseClient<Database>`
// que espera core son el mismo objeto, pero sus genéricos no coinciden entre
// versiones (@supabase/ssr añade un tercer parámetro de esquema). Se ajusta aquí,
// en un solo lugar.
type Sesion = Parameters<typeof cliente.chargeSale>[0];
let db: Sesion | null = null;
const sesion = (): Sesion => (db ??= createClient() as unknown as Sesion);

export type { SaleResult, CajaInfo, Comprobante } from "@turkana/core/pos-client";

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
