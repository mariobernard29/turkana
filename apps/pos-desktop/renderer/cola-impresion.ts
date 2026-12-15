// La cola de impresión, vaciada desde la app: lo que hacía el agente
// (tools/print-agent/agent.mjs), ahora dentro de la caja de escritorio.
//
// La caja de escritorio imprime lo suyo directo por TCP y no usa la cola. La
// cola es de los demás: el iPad y el POS web dejan sus tickets en `print_jobs`
// porque desde la nube no se alcanza una IP de la tienda, y esta PC es la única
// que la alcanza. Mientras la app esté abierta con una cajera adentro:
//
// · recoge los trabajos de su impresora (Realtime + revisión cada 5 s) y los
//   manda por el mismo socket del proceso principal, que pone en fila esto y
//   los tickets propios (la POS895 acepta una conexión a la vez);
// · late en `printers.last_seen_at` si la impresora contesta, que es lo que el
//   iPad mira para decidir si encola o usa el diálogo del navegador;
// · devuelve a la cola lo que se quedó a medias (la PC se apagó imprimiendo).
//
// Puede convivir con el agente: el reclamo es atómico (update … where status =
// 'pending'), así que cada trabajo lo imprime uno solo.
import { resolvePrinter } from "@turkana/core/print-queue";
import { db } from "./supabase";
import { cajaActual } from "./plataforma";

const LATIDO_MS = 30_000;
const REVISION_MS = 5_000;
const LIMPIEZA_MS = 60 * 60 * 1000;
const MAX_INTENTOS = 3;
const ATORADO_MS = 120_000;

type Impresora = { id: string; host: string; port: number };

/** `alArrancar` avisa cuando terminó el primer intento (con o sin impresora). */
export function iniciarColaImpresion(alArrancar?: () => void): () => void {
  let impresora: Impresora | null = null;
  let vaciando = false;
  let detenida = false;
  const timers: ReturnType<typeof setInterval>[] = [];
  let canal: ReturnType<typeof db.channel> | null = null;

  async function averiguarImpresora(): Promise<Impresora | null> {
    const p = await resolvePrinter(db, cajaActual()).catch(() => null);
    return p?.host ? { id: p.id, host: p.host, port: p.port ?? 9100 } : null;
  }

  async function vaciar() {
    if (vaciando || detenida || !impresora || !navigator.onLine) return;
    vaciando = true;
    const imp = impresora;
    let contesta = false;
    try {
      for (;;) {
        if (detenida) return;
        const { data, error } = await db
          .from("print_jobs").select("id, payload, attempts, label")
          .eq("printer_id", imp.id).eq("status", "pending")
          .order("created_at", { ascending: true }).limit(1);
        if (error) return;
        const job = data?.[0];
        if (!job) return;

        // Antes de tomar el primero, que la impresora conteste. Una PC fuera de
        // la tienda (o con la impresora apagada) no debe reclamar tickets que no
        // puede imprimir: los gastaría en intentos y quedarían como fallidos. Sin
        // reclamar siguen pendientes, para quien sí la alcance o para cuando
        // vuelva.
        if (!contesta) {
          contesta = await window.turkana.impresora.probar(imp.host, imp.port);
          if (!contesta || detenida) return;
        }

        const { data: tomado } = await db
          .from("print_jobs")
          .update({ status: "printing", claimed_at: new Date().toISOString(), attempts: job.attempts + 1 })
          .eq("id", job.id).eq("status", "pending")
          .select("id");
        if (!tomado?.length) continue; // lo tomó el agente u otra caja

        const r = await window.turkana.impresora.imprimir(imp.host, imp.port, job.payload);
        if (r.ok) {
          await db.from("print_jobs")
            .update({ status: "done", printed_at: new Date().toISOString(), error: null })
            .eq("id", job.id);
        } else {
          const intentos = job.attempts + 1;
          const reintentar = intentos < MAX_INTENTOS;
          await db.from("print_jobs")
            .update({ status: reintentar ? "pending" : "error", error: r.error })
            .eq("id", job.id);
          console.warn(`[cola] falló ${job.label ?? job.id.slice(0, 8)}: ${r.error}`);
          // Si la impresora no contesta, no tiene caso seguir con el resto ahora.
          return;
        }
      }
    } finally {
      vaciando = false;
    }
  }

  async function latir() {
    if (detenida || !impresora || vaciando) return;
    if (!(await window.turkana.impresora.probar(impresora.host, impresora.port))) return;
    await db.from("printers").update({ last_seen_at: new Date().toISOString() }).eq("id", impresora.id);
  }

  async function limpiar() {
    if (detenida || !impresora) return;
    const atorados = new Date(Date.now() - ATORADO_MS).toISOString();
    await db.from("print_jobs")
      .update({ status: "pending", error: "Se reintentó: no se terminó de imprimir" })
      .eq("printer_id", impresora.id).eq("status", "printing").lt("claimed_at", atorados);
  }

  // Si la app abrió sin internet todavía no se sabe cuál es la impresora: se
  // vuelve a intentar en cada revisión hasta averiguarlo.
  let preparando = false;
  async function preparar() {
    if (impresora || preparando || detenida || !navigator.onLine) return;
    preparando = true;
    try {
      impresora = await averiguarImpresora();
      if (!impresora || detenida) return;
      canal = db.channel(`cola-impresion-${impresora.id}`)
        .on("postgres_changes",
          { event: "INSERT", schema: "public", table: "print_jobs", filter: `printer_id=eq.${impresora.id}` },
          () => void vaciar())
        .subscribe();
      await limpiar();
      await latir();
    } finally {
      preparando = false;
    }
  }

  void preparar().catch((e) => console.warn("[cola] no arrancó:", e)).then(() => { alArrancar?.(); return vaciar(); });
  timers.push(setInterval(() => void latir(), LATIDO_MS));
  timers.push(setInterval(() => void preparar().then(vaciar), REVISION_MS));
  timers.push(setInterval(() => void limpiar(), LIMPIEZA_MS));

  return () => {
    detenida = true;
    timers.forEach(clearInterval);
    if (canal) void db.removeChannel(canal);
  };
}
