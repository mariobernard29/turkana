// Cola de impresión. La app deja aquí los bytes ESC/POS ya armados y el agente
// que corre en la PC del mostrador los recoge y los manda a la impresora. Desde
// la nube no hay forma de hablarle a una IP de la tienda, así que el sentido de
// la conexión se invierte: el que está adentro es quien pregunta.
//
// Lo usan las dos puertas de la caja: las server actions y pos-client (la RLS
// deja al personal leer y escribir `printers` y `print_jobs`). Quien llama dice
// qué caja es el equipo y quién imprime.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { DocType } from "./escpos";

type DB = SupabaseClient<Database>;

// Cuánto puede callarse el agente antes de darlo por caído. Late cada 30 s.
const HEARTBEAT_MS = 90_000;
// Un trabajo que lleva más de esto en 'printing' es un fantasma: el agente lo
// tomó y se murió antes de terminar. Nadie lo reclamaba y se quedaba ahí para
// siempre, inflando el contador de la cola y asustando a la cajera.
const STUCK_MS = 120_000;

export type PrinterStatus = {
  configured: boolean;
  online: boolean;
  name: string | null;
  lastSeenAt: string | null;
  pending: number;
  failed: number;
  /** Hay trabajos en cola pero no hay quien los imprima: la cola está atorada. */
  stale: boolean;
};

type PrinterRow = { id: string; name: string; last_seen_at: string | null; host: string | null; port: number | null };

// La impresora de esta caja, o la compartida. Con una sola impresora en la
// tienda las dos cajas caen en la misma y sus tickets salen en el mostrador. La
// caja de escritorio la usa además para saber a qué IP abrir el socket directo.
export async function resolvePrinter(db: DB, registerId: string | null): Promise<PrinterRow | null> {
  if (registerId) {
    const { data } = await db
      .from("printers").select("id, name, last_seen_at, host, port")
      .eq("register_id", registerId).eq("is_active", true)
      .limit(1).maybeSingle();
    if (data) return data as unknown as PrinterRow;
  }

  const { data: def } = await db
    .from("printers").select("id, name, last_seen_at, host, port")
    .eq("is_active", true).eq("is_default", true)
    .limit(1).maybeSingle();
  if (def) return def as unknown as PrinterRow;

  const { data: first } = await db
    .from("printers").select("id, name, last_seen_at, host, port")
    .eq("is_active", true).order("created_at").limit(1).maybeSingle();
  return (first as unknown as PrinterRow) ?? null;
}

const isOnline = (lastSeen: string | null) =>
  !!lastSeen && Date.now() - new Date(lastSeen).getTime() < HEARTBEAT_MS;

export async function printerStatus(db: DB, registerId: string | null): Promise<PrinterStatus> {
  const printer = await resolvePrinter(db, registerId);

  if (!printer) {
    return { configured: false, online: false, name: null, lastSeenAt: null, pending: 0, failed: 0, stale: false };
  }

  await recoverStuckJobs(db, printer.id);

  const { count: pending } = await db
    .from("print_jobs").select("id", { count: "exact", head: true })
    .eq("printer_id", printer.id).in("status", ["pending", "printing"]);

  // Sólo los errores recientes: uno de ayer ya no dice nada del turno de hoy.
  const since = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const { count: failed } = await db
    .from("print_jobs").select("id", { count: "exact", head: true })
    .eq("printer_id", printer.id).eq("status", "error").gte("created_at", since);

  const online = isOnline(printer.last_seen_at);
  return {
    configured: true,
    online,
    name: printer.name,
    lastSeenAt: printer.last_seen_at,
    pending: pending ?? 0,
    failed: failed ?? 0,
    stale: !online && (pending ?? 0) > 0,
  };
}

// Devuelve a la cola los trabajos que el agente tomó y nunca terminó (se apagó
// la PC a media impresión). Corre desde el POS cada 60 s, así que la cola se
// auto-repara sin que nadie tenga que entrar al panel.
async function recoverStuckJobs(db: DB, printerId: string): Promise<void> {
  const since = new Date(Date.now() - STUCK_MS).toISOString();
  const revive = { status: "pending", error: "Se reintentó: el agente no terminó de imprimirlo" };
  const stuck = () => db.from("print_jobs").update(revive).eq("printer_id", printerId).eq("status", "printing");

  // Dos consultas en vez de un `.or(...)`: la sintaxis de PostgREST con una
  // fecha ISO dentro es fácil de romper sin que nadie se entere, y si esto falla
  // en silencio el ticket fantasma se queda atorado otra vez. El caso normal es
  // el primero; el segundo es una red por si `claimed_at` quedó vacío.
  const [viejos, sinFecha] = await Promise.all([
    stuck().lt("claimed_at", since),
    stuck().is("claimed_at", null),
  ]);
  const error = viejos.error ?? sinFecha.error;
  if (error) console.error("[print] no se pudo recuperar la cola atorada:", error.message);
}

export type EnqueueResult =
  | { ok: true; jobId: string }
  | { ok: false; reason: "sin-impresora" | "agente-caido" | "error"; error?: string };

export type EnqueueInput = {
  docType: DocType;
  label?: string;
  payloadB64: string;
  sessionId?: string;
  printerId?: string;
};

export async function enqueuePrintJob(
  db: DB,
  ctx: { registerId: string | null; staffId: string },
  input: EnqueueInput,
): Promise<EnqueueResult> {
  const printer = input.printerId
    ? ((await db.from("printers").select("id, name, last_seen_at, host, port").eq("id", input.printerId).maybeSingle()).data as unknown as PrinterRow | null)
    : await resolvePrinter(db, ctx.registerId);

  if (!printer) return { ok: false, reason: "sin-impresora" };

  // Si el agente no está latiendo, encolar sería peor que no imprimir: el ticket
  // saldría solo horas después, cuando ya nadie lo espera. Mejor devolverlo al
  // navegador para que el cajero imprima por el camino de siempre.
  if (!isOnline(printer.last_seen_at)) return { ok: false, reason: "agente-caido" };

  const { data, error } = await db.from("print_jobs").insert({
    printer_id: printer.id,
    doc_type: input.docType,
    label: input.label ?? null,
    payload: input.payloadB64,
    session_id: input.sessionId ?? null,
    created_by: ctx.staffId,
  }).select("id").single();

  if (error || !data) return { ok: false, reason: "error", error: error?.message };
  return { ok: true, jobId: (data as { id: string }).id };
}
