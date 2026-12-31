// Lo que se ve de las actualizaciones (el trabajo lo hace el proceso principal,
// electron/actualizaciones.ts): un aviso bajo el encabezado cuando hay una
// versión lista, y la sección Ajustes → Actualizaciones, como en Vanguard CRM.
import { useEffect, useState } from "react";
import { CheckCircle2, Download, Loader2, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import type { EstadoActualizacion } from "../electron/actualizaciones";

export function useActualizacion(): EstadoActualizacion | null {
  const [e, setE] = useState<EstadoActualizacion | null>(null);
  useEffect(() => {
    void window.turkana.actualizacion.estado().then(setE);
    return window.turkana.actualizacion.alCambiar(setE);
  }, []);
  return e;
}

function confirmarEInstalar(version: string) {
  if (!window.confirm(`Se instala la versión ${version}. La app se cierra unos segundos y se vuelve a abrir sola.\n\nHazlo cuando no estés cobrando. ¿Actualizar ahora?`)) return;
  void window.turkana.actualizacion.instalar();
}

// Bajo el encabezado, sólo cuando hay algo que decir.
export function AvisoActualizacion() {
  const e = useActualizacion();
  if (e?.estado === "instalando") {
    return (
      <div className="flex items-center justify-center gap-2 bg-gold px-4 py-1.5 text-xs text-ink">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Actualizando a la versión {e.version}… la app se vuelve a abrir sola.
      </div>
    );
  }
  if (e?.estado !== "lista") return null;
  return (
    <div className="flex items-center justify-center gap-3 bg-gold/20 px-4 py-1.5 text-xs text-ink">
      <Sparkles className="h-3.5 w-3.5 text-gold-dark" strokeWidth={1.5} />
      <span>Hay una versión nueva ({e.version}). Se instala sola {e.seInstala === "ahora" ? "en unos segundos" : "esta noche"}.</span>
      <button onClick={() => confirmarEInstalar(e.version)} className="rounded-full bg-ink px-3 py-0.5 text-[11px] uppercase tracking-wider text-cream hover:bg-gold-dark">
        Actualizar ahora
      </button>
    </div>
  );
}

const fecha = (iso: string) => new Date(iso).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });

// Ajustes → Actualizaciones.
export function SeccionActualizaciones() {
  const e = useActualizacion();
  const [version, setVersion] = useState("");
  useEffect(() => { void window.turkana.version().then(setVersion); }, []);
  const ocupado = e?.estado === "buscando" || e?.estado === "descargando" || e?.estado === "instalando";

  return (
    <section className="max-w-2xl rounded-2xl border border-ink/10 bg-white p-6 shadow-sm">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-lg text-ink">Actualizaciones</h2>
        <span className="text-xs text-muted">Versión instalada <span className="font-medium tabular-nums text-ink">{version || "…"}</span></span>
      </div>
      <p className="mt-1 text-sm text-muted">
        La app busca versiones nuevas sola cada media hora y las descarga en segundo plano. Se instalan solas al prender
        la computadora o de noche (de 10 p.m. a 8 a.m.), para no interrumpir una venta. Si quieres, puedes instalarla ahora.
      </p>

      <div className="mt-4 rounded-xl bg-cream px-4 py-3 text-sm">
        {!e && <span className="text-muted">…</span>}
        {e?.estado === "inactivo" && <span className="text-muted">{e.motivo ?? "Sin revisar todavía."}</span>}
        {e?.estado === "buscando" && <span className="flex items-center gap-2 text-muted"><RefreshCw className="h-4 w-4 animate-spin" /> Buscando actualizaciones…</span>}
        {e?.estado === "al-dia" && <span className="flex items-center gap-2 text-green-700"><CheckCircle2 className="h-4 w-4" /> Tienes la última versión · revisado {fecha(e.revisadoEl)}</span>}
        {e?.estado === "descargando" && (
          <div>
            <div className="mb-1.5 flex justify-between text-muted"><span>Descargando la versión {e.version}…</span><span className="tabular-nums">{e.porcentaje} %</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-ink/10"><div className="h-full bg-gold transition-all" style={{ width: `${e.porcentaje}%` }} /></div>
          </div>
        )}
        {e?.estado === "lista" && <span className="flex items-center gap-2 text-ink"><Sparkles className="h-4 w-4 text-gold-dark" /> La versión {e.version} está lista. Se instala {e.seInstala}.</span>}
        {e?.estado === "instalando" && <span className="flex items-center gap-2 text-ink"><Loader2 className="h-4 w-4 animate-spin" /> Instalando la versión {e.version}…</span>}
        {e?.estado === "error" && <span className="flex items-start gap-2 text-red-700"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> No se pudo revisar ({fecha(e.revisadoEl)}): {e.mensaje}. Se vuelve a intentar sola.</span>}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {e?.estado === "lista" ? (
          <button onClick={() => confirmarEInstalar(e.version)} className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2 text-xs uppercase tracking-wider text-cream hover:bg-gold-dark">
            <Download className="h-3.5 w-3.5" /> Actualizar ahora
          </button>
        ) : (
          <button onClick={() => void window.turkana.actualizacion.revisar()} disabled={ocupado || e?.estado === "inactivo"}
            className="inline-flex items-center gap-2 rounded-full border border-ink/15 px-5 py-2 text-xs uppercase tracking-wider text-ink hover:border-gold disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${e?.estado === "buscando" ? "animate-spin" : ""}`} /> Buscar actualizaciones
          </button>
        )}
      </div>
    </section>
  );
}
