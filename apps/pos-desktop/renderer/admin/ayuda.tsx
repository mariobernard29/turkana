// Ajustes → Correo y Ajustes → Ayuda, dentro de la app. En la web las dos
// pantallas leían con la llave de servicio en el servidor; aquí todo se revisa
// con la sesión de quien está en la caja (lo que ve el personal, bajo RLS), más
// lo que sólo sabe esta PC: su caja, su impresora y las ventas sin subir.
import { useEffect, useState } from "react";
import {
  Activity, BookOpen, CheckCircle2, Database, Download, ExternalLink, Loader2, Monitor,
  Phone, Printer, Timer, TriangleAlert, XCircle,
} from "lucide-react";
import { SUPPORT } from "@turkana/core/business";
import { loadOpenSessions } from "@turkana/core/cash-report";
import { formatStore } from "@turkana/core/dates";
import { useLiveRefresh } from "@turkana/pos-ui/plataforma";
import { TestEmail } from "@/components/admin/test-email";
import { SeccionActualizaciones } from "../actualizacion";
import { cajaActual } from "../plataforma";
import { navegar } from "../eventos";
import { db } from "../supabase";
import { Encabezado } from "./ajustes";
import { useDatos } from "./comun";

// ── Correo ───────────────────────────────────────────────────────────────────
export function AjustesCorreo() {
  return (
    <div className="space-y-6">
      <Encabezado
        titulo="Correo"
        desc="Envía un correo de prueba para comprobar que los correos del sistema (cortes, avisos, reportes) están saliendo. Sólo se puede mandar a los correos de administración guardados en Ajustes → Negocio."
      />
      <TestEmail />
    </div>
  );
}

// ── Actualizaciones ──────────────────────────────────────────────────────────
export function AjustesActualizaciones() {
  return (
    <div className="space-y-6">
      <Encabezado titulo="Actualizaciones" desc="Qué versión tiene esta computadora y cuándo se instala la siguiente." />
      <SeccionActualizaciones />
    </div>
  );
}

// ── Ayuda ────────────────────────────────────────────────────────────────────
// Cuánto puede callarse una impresora antes de darla por caída. Quien la
// atiende (esta app o el agente viejo) late cada 30 s.
const LATIDO_MS = 90_000;

type Nivel = "ok" | "aviso" | "falla";
type Chequeo = { nombre: string; nivel: Nivel; detalle: string; icono: typeof Database; accion?: { texto: string; href: string } };

const seguro = async <T,>(fn: () => Promise<T>, otro: T): Promise<T> => {
  try { return await fn(); } catch { return otro; }
};

async function revisar(): Promise<Chequeo[]> {
  const out: Chequeo[] = [];

  const t0 = Date.now();
  const bd = await seguro(async () => !(await db.from("app_settings").select("key").limit(1)).error, false);
  const ms = Date.now() - t0;
  out.push({
    nombre: "Base de datos", icono: Database,
    nivel: bd ? (ms > 1500 ? "aviso" : "ok") : "falla",
    detalle: bd
      ? `Conectada · respondió en ${ms} ms${ms > 1500 ? " (va lenta)" : ""}`
      : "No responde. Se puede seguir cobrando: las ventas se guardan en esta PC y se suben al volver la conexión.",
  });
  // Sin base, lo demás saldría en ceros y confundiría.
  if (!bd) return out;

  type Imp = { name: string; host: string; port: number; last_seen_at: string | null };
  const impresoras = await seguro(async () => {
    const { data } = await db.from("printers").select("name, host, port, last_seen_at").eq("is_active", true);
    return (data ?? []) as Imp[];
  }, [] as Imp[]);
  if (!impresoras.length) {
    out.push({ nombre: "Impresora de tickets", icono: Printer, nivel: "aviso", detalle: "No hay ninguna impresora dada de alta.", accion: { texto: "Configurar", href: "/admin/ajustes/impresoras" } });
  }
  for (const p of impresoras) {
    const viva = p.last_seen_at && Date.now() - new Date(p.last_seen_at).getTime() < LATIDO_MS;
    out.push({
      nombre: `Impresora · ${p.name}`, icono: Printer, nivel: viva ? "ok" : "aviso",
      detalle: viva
        ? `Encendida y respondiendo en ${p.host}:${p.port}`
        : `No contesta${p.last_seen_at ? ` desde ${formatStore(p.last_seen_at)}` : ""}. Se puede cobrar y cerrar turno igual: el ticket sale por la impresora de Windows.`,
      accion: viva ? undefined : { texto: "Ver impresoras", href: "/admin/ajustes/impresoras" },
    });
  }

  const enCola = await seguro(async () => {
    const { count } = await db.from("print_jobs").select("id", { count: "exact", head: true }).in("status", ["pending", "printing", "error"]);
    return count ?? 0;
  }, 0);
  out.push({
    nombre: "Cola de impresión (tickets del iPad)", icono: Activity, nivel: enCola === 0 ? "ok" : "aviso",
    detalle: enCola === 0 ? "Sin tickets pendientes." : `${enCola} ticket(s) sin salir. Nunca impide cobrar ni cerrar el turno.`,
    accion: enCola === 0 ? undefined : { texto: "Ver la cola", href: "/admin/ajustes/impresoras" },
  });

  const maxHoras = await seguro(async () => {
    const { data } = await db.from("app_settings").select("value").eq("key", "session_max_hours").maybeSingle();
    return parseInt((data as { value?: string } | null)?.value ?? "", 10) || 12;
  }, 12);
  const abiertos = await seguro(() => loadOpenSessions(db), []);
  const masViejo = abiertos.reduce((max, s) => Math.max(max, Math.floor((Date.now() - new Date(s.openedAt).getTime()) / 3_600_000)), 0);
  out.push({
    nombre: "Turnos de caja", icono: Timer, nivel: masViejo >= maxHoras ? "aviso" : "ok",
    detalle: abiertos.length === 0
      ? "Ningún turno abierto."
      : `${abiertos.length} turno(s) abierto(s); el más antiguo lleva ${masViejo} h.${masViejo >= maxHoras ? " Conviene hacer el corte." : ""}`,
    accion: abiertos.length ? { texto: "Ver cortes", href: "/admin/reportes/cortes" } : undefined,
  });
  return out;
}

// Lo que sólo sabe esta PC.
type Equipo = { version: string; caja: string; impresora: string; impresoraOk: boolean | null; pendientes: number; conflictos: number };
async function esteEquipo(): Promise<Equipo> {
  const version = await seguro(() => window.turkana.version(), "?");
  const id = cajaActual();
  const caja = !id ? "Sin caja asignada" : await seguro(async () => {
    const { data } = await db.from("cash_registers").select("name").eq("id", id).maybeSingle();
    return (data as { name: string } | null)?.name ?? "Una caja que ya no existe";
  }, "Sin conexión para consultarla");
  const imp = (await seguro(() => window.turkana.local.leer("impresora"), null))?.valor as { name: string; host: string; port: number } | null;
  const impresoraOk = imp?.host ? await seguro(() => window.turkana.impresora.probar(imp.host, imp.port), false) : null;
  const { pending, conflict } = await seguro(() => window.turkana.local.outbox.conteo(), { pending: 0, conflict: 0 });
  return {
    version, caja,
    impresora: imp?.host ? `${imp.name} (${imp.host}:${imp.port})` : "Sin impresora para esta caja",
    impresoraOk, pendientes: pending, conflictos: conflict,
  };
}

const ESTILO: Record<Nivel, { punto: string; texto: string }> = {
  ok: { punto: "bg-green-500", texto: "text-green-700" },
  aviso: { punto: "bg-amber-500", texto: "text-amber-700" },
  falla: { punto: "bg-red-500", texto: "text-red-700" },
};

// Lo que de verdad pasa en la tienda, escrito para quien está en el mostrador.
// Es la versión de la app: aquí no hay navegador ni copia guardada que vaciar.
const PROBLEMAS: { titulo: string; pasos: string[] }[] = [
  {
    titulo: "No sale el ticket de una venta",
    pasos: [
      "Mira la barra de impresión, debajo del encabezado: si dice «no contesta», la impresora no está respondiendo.",
      "Revisa que esté encendida, con papel y con su cable de red conectado.",
      "Toca «Página de prueba» en la barra. Si sale, vuelve a imprimir con «Reimprimir último».",
      "Mientras tanto puedes seguir cobrando: el ticket sale por la impresora de Windows y la venta ya quedó guardada.",
    ],
  },
  {
    titulo: "No salen los tickets del iPad",
    pasos: [
      "Los imprime esta app: tiene que estar abierta y con alguien adentro. Cerrar la ventana con la X no la apaga.",
      "Si alguien tocó «Salir», vuelve a entrar con tu número de empleado.",
      "En la barra de impresión, «Cola» dice cuántos están por salir. Si dice «fallidos», arregla la impresora y toca «Reintentar».",
    ],
  },
  {
    titulo: "No me deja cerrar el turno",
    pasos: [
      "La impresora NUNCA impide cerrar un turno, aunque esté en ámbar o en rojo.",
      "Menú Caja → Corte de caja, captura lo contado y presiona «Cerrar caja».",
      "Si aparece un mensaje en rojo, léelo y avísale a soporte con ese texto tal cual.",
      "Cerrar el turno necesita internet. Si no hay, espera a que regrese: no se pierde nada.",
    ],
  },
  {
    titulo: "Se fue el internet",
    pasos: [
      "Puedes seguir cobrando: las ventas se guardan en esta PC y el ticket sale igual.",
      "Arriba se ve cuántas ventas están pendientes de subir. Se suben solas al volver la conexión.",
      "Sin internet no se puede: abrir o cerrar turno, apartar, fiar ni hacer cambios.",
    ],
  },
  {
    titulo: "La app me sacó a la pantalla de entrada",
    pasos: [
      "Vuelve a entrar con tu número de empleado y contraseña: el turno y las ventas siguen ahí.",
      "Pasa si alguien tocó «Salir» con la misma cuenta en otro equipo (el iPad o un navegador).",
    ],
  },
  {
    titulo: "Cambié un precio y el POS sigue con el viejo",
    pasos: [
      "El catálogo se actualiza solo en uno o dos segundos.",
      "Las piezas que ya estaban en el ticket conservan a propósito su precio: sale un aviso azul.",
      "Para cobrar con el precio nuevo, quita la pieza y vuelve a agregarla.",
    ],
  },
  {
    titulo: "Los números de ventas no me cuadran",
    pasos: [
      "«Ventas hoy» del panel cuenta el día completo, de todas las cajas y también la tienda en línea.",
      "El corte de caja cuenta sólo ese turno: si hubo dos turnos no coincide con el día.",
      "Una venta cancelada deja de sumar en el panel, pero el corte del turno donde se cobró no se toca.",
    ],
  },
  {
    titulo: "Se quedó un turno abierto de un día anterior",
    pasos: [
      "Entra con esa caja y haz el corte normalmente: el dinero se registra en ese turno.",
      "Si el corte ya no corresponde a la realidad, hazlo igual y anota la diferencia en el conteo.",
      "El panel avisa cuando un turno pasa de 12 horas abierto; se cambia en Ajustes → Negocio.",
    ],
  },
];

function Manual() {
  const [msg, setMsg] = useState<{ k: "ok" | "err"; t: string } | null>(null);
  const [ocupado, setOcupado] = useState<"abrir" | "guardar" | null>(null);
  const abrir = async () => {
    setOcupado("abrir"); setMsg(null);
    const r = await window.turkana.manual.abrir();
    setOcupado(null);
    if (!r.ok) setMsg({ k: "err", t: `No se pudo abrir el PDF${r.error ? `: ${r.error}` : ""}. Prueba con «Guardar una copia».` });
  };
  const guardar = async () => {
    setOcupado("guardar"); setMsg(null);
    const r = await window.turkana.manual.guardar();
    setOcupado(null);
    if (r.ok) setMsg({ k: "ok", t: `Guardado en ${r.ruta}` });
    else if (!r.cancelado) setMsg({ k: "err", t: `No se pudo guardar${r.error ? `: ${r.error}` : ""}.` });
  };
  return (
    <div className="flex items-start gap-4 rounded-2xl border border-ink/10 bg-white p-5 shadow-sm">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold">
        <BookOpen className="h-5 w-5" strokeWidth={1.5} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-base text-ink">Manual de uso</h2>
        <p className="mt-1 text-sm text-muted">
          Cómo entrar, cobrar, apartar, fiar, hacer cambios y el corte; qué hacer sin internet; el panel, el catálogo,
          el inventario, los reportes y los usuarios. Viene dentro de la app: se abre aunque no haya internet.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={() => void abrir()} disabled={!!ocupado}
            className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-xs uppercase tracking-wider text-cream hover:bg-gold-dark disabled:opacity-50">
            {ocupado === "abrir" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookOpen className="h-3.5 w-3.5" />} Abrir el manual (PDF)
          </button>
          <button onClick={() => void guardar()} disabled={!!ocupado}
            className="inline-flex items-center gap-2 rounded-full border border-ink/15 px-4 py-2 text-xs uppercase tracking-wider text-ink hover:border-gold disabled:opacity-50">
            {ocupado === "guardar" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Guardar una copia
          </button>
          <button onClick={() => window.open(SUPPORT.manualUrl, "_blank")}
            className="inline-flex items-center gap-2 rounded-full border border-ink/15 px-4 py-2 text-xs uppercase tracking-wider text-ink hover:border-gold">
            <ExternalLink className="h-3.5 w-3.5" /> Versión en línea
          </button>
        </div>
        {msg && <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${msg.k === "ok" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{msg.t}</p>}
      </div>
    </div>
  );
}

export function AjustesAyuda() {
  useLiveRefresh(["print_jobs", "cash_sessions", "printers"]);
  const { datos: chequeos, recargar } = useDatos(revisar, []);
  const { datos: equipo, recargar: recargarEquipo } = useDatos(esteEquipo, []);
  const [online, setOnline] = useState(navigator.onLine);

  // Se revisa sola cada 30 s, y al volver o irse el internet.
  useEffect(() => {
    const t = setInterval(() => { recargar(); recargarEquipo(); }, 30_000);
    const cambio = () => { setOnline(navigator.onLine); recargar(); recargarEquipo(); };
    window.addEventListener("online", cambio);
    window.addEventListener("offline", cambio);
    return () => { clearInterval(t); window.removeEventListener("online", cambio); window.removeEventListener("offline", cambio); };
  }, [recargar, recargarEquipo]);

  const hayFalla = !!chequeos?.some((c) => c.nivel === "falla");
  const hayAviso = !!chequeos?.some((c) => c.nivel === "aviso");

  return (
    <div className="space-y-8">
      <Encabezado titulo="Ayuda" desc="Estado del sistema, qué hacer si algo falla, el manual de uso y a quién llamar." />

      {chequeos && (
        <section className={`rounded-2xl border p-6 ${hayFalla ? "border-red-200 bg-red-50" : hayAviso ? "border-amber-200 bg-amber-50" : "border-green-200 bg-green-50"}`}>
          <p className={`flex items-center gap-2 text-lg ${hayFalla ? "text-red-800" : hayAviso ? "text-amber-900" : "text-green-800"}`}>
            {hayFalla ? <XCircle className="h-5 w-5" /> : hayAviso ? <TriangleAlert className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
            {hayFalla ? "Hay algo que impide trabajar" : hayAviso ? "El sistema funciona, con avisos" : "Todo funcionando"}
          </p>
          <p className={`mt-1 text-sm ${hayFalla ? "text-red-700" : hayAviso ? "text-amber-800" : "text-green-700"}`}>
            {hayFalla
              ? "Revisa abajo lo marcado en rojo y llama a soporte si no se resuelve."
              : hayAviso
                ? "Se puede cobrar y cerrar turno con normalidad. Los avisos son cosas que conviene atender."
                : "Todos los servicios responden. Esta pantalla se revisa sola cada 30 segundos."}
          </p>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-ink/10 bg-white shadow-sm">
        <div className="border-b border-ink/10 px-6 py-4">
          <h2 className="text-lg text-ink">Estado de los servicios</h2>
          <p className="mt-1 text-xs text-muted">Se revisa solo cada 30 segundos.</p>
        </div>
        {!chequeos ? (
          <p className="flex items-center gap-2 px-6 py-5 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Revisando…</p>
        ) : (
          <ul>
            {chequeos.map((c) => (
              <li key={c.nombre} className="flex flex-wrap items-start gap-3 border-b border-ink/5 px-6 py-4 last:border-0">
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${ESTILO[c.nivel].punto}`} />
                <c.icono className="mt-0.5 h-4 w-4 shrink-0 text-muted" strokeWidth={1.5} />
                <div className="min-w-[200px] flex-1">
                  <p className="text-sm text-ink">{c.nombre}</p>
                  <p className={`mt-0.5 text-sm ${c.nivel === "ok" ? "text-muted" : ESTILO[c.nivel].texto}`}>{c.detalle}</p>
                </div>
                {c.accion && (
                  <button onClick={() => navegar(c.accion!.href)} className="rounded-full border border-ink/15 px-3 py-1.5 text-xs text-ink transition-colors hover:border-gold">
                    {c.accion.texto}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-ink/10 bg-white p-6 shadow-sm">
        <h2 className="flex items-center gap-2 text-lg text-ink"><Monitor className="h-4 w-4 text-muted" strokeWidth={1.5} /> Este equipo</h2>
        <p className="mt-1 text-sm text-muted">Lo que le sirve a soporte para saber qué pasa en esta computadora.</p>
        <dl className="mt-4 space-y-2 text-sm">
          <Fila etiqueta="Conexión a internet" valor={online ? "En línea" : "Sin conexión"} color={online ? "text-green-700" : "text-red-700"} />
          <Fila etiqueta="Versión de la app" valor={equipo ? `Turkana POS ${equipo.version}` : "…"} />
          <Fila etiqueta="Caja de este equipo" valor={equipo?.caja ?? "…"} />
          <Fila etiqueta="Impresora de esta caja" valor={equipo?.impresora ?? "…"} />
          {equipo?.impresoraOk !== null && equipo?.impresoraOk !== undefined && (
            <Fila etiqueta="¿Contesta desde esta PC?" valor={equipo.impresoraOk ? "Sí" : "No"} color={equipo.impresoraOk ? "text-green-700" : "text-red-700"} />
          )}
          <Fila
            etiqueta="Ventas sin subir"
            valor={!equipo ? "…" : equipo.pendientes + equipo.conflictos === 0 ? "Ninguna" : `${equipo.pendientes} pendiente(s)${equipo.conflictos ? ` · ${equipo.conflictos} con conflicto` : ""}`}
            color={equipo && equipo.conflictos ? "text-red-700" : undefined}
          />
        </dl>
      </section>

      <section className="overflow-hidden rounded-2xl border border-ink/10 bg-white shadow-sm">
        <div className="border-b border-ink/10 px-6 py-4">
          <h2 className="text-lg text-ink">Si algo falla</h2>
          <p className="mt-1 text-xs text-muted">Toca un problema para ver los pasos.</p>
        </div>
        {PROBLEMAS.map((p) => (
          <details key={p.titulo} className="group border-b border-ink/5 last:border-0">
            <summary className="cursor-pointer list-none px-6 py-4 text-sm text-ink transition-colors hover:bg-cream/50">
              <span className="mr-2 text-muted group-open:hidden">+</span>
              <span className="mr-2 hidden text-muted group-open:inline">−</span>
              {p.titulo}
            </summary>
            <ol className="list-decimal space-y-2 px-6 pb-5 pl-14 text-sm text-muted">
              {p.pasos.map((paso) => <li key={paso}>{paso}</li>)}
            </ol>
          </details>
        ))}
      </section>

      <section className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Manual />
        <div className="flex items-start gap-4 rounded-2xl border border-ink/10 bg-white p-5 shadow-sm">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold">
            <Phone className="h-5 w-5" strokeWidth={1.5} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base text-ink">Soporte técnico</h2>
            <p className="mt-1 text-lg font-medium tabular-nums text-ink">{SUPPORT.phoneDisplay}</p>
            <p className="mt-1 text-sm text-muted">Ten a la mano qué estabas haciendo, el texto exacto del error y los datos de «Este equipo».</p>
          </div>
        </div>
      </section>
    </div>
  );
}

function Fila({ etiqueta, valor, color }: { etiqueta: string; valor: string; color?: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-muted">{etiqueta}</dt>
      <dd className={`text-right ${color ?? "text-ink"}`}>{valor}</dd>
    </div>
  );
}
