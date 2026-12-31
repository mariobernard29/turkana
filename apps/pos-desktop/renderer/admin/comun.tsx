// Piezas comunes de las pantallas del admin en la caja de escritorio.
import { useCallback, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { alRefrescar } from "../eventos";
import { CargadorSeccion } from "../cargador";

export const SITIO_WEB = (import.meta.env.VITE_SITIO_WEB as string | undefined)?.replace(/\/+$/, "") ?? "";

export function KpiCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-ink/10 bg-white p-6 shadow-sm">
      <p className="text-xs uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-3 text-3xl font-semibold tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

// Carga los datos de una pantalla y los vuelve a cargar con cada refresco (los
// mismos avisos de Realtime que usa la caja).
export function useDatos<T>(cargar: () => Promise<T>, deps: unknown[]): { datos: T | null; error: string | null; recargar: () => void } {
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const recargar = useCallback(() => {
    cargar().then((d) => { setDatos(d); setError(null); }, (e) => setError(e instanceof Error ? e.message : String(e)));
  }, deps);
  useEffect(() => {
    recargar();
    return alRefrescar(recargar);
  }, [recargar]);
  return { datos, error, recargar };
}

export function Cargando({ error }: { error?: string | null }) {
  if (error) return <p className="rounded-xl bg-red-50 p-4 text-sm text-red-800">No se pudo cargar: {error}</p>;
  return <CargadorSeccion />;
}

// Las pantallas que todavía no se pasan a la app: se abren en la web, en el
// navegador. Se van quitando conforme cada una llega aquí (F6).
export function TodaviaEnLaWeb({ ruta, titulo }: { ruta: string; titulo: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-ink/15 bg-white p-12 text-center">
      <p className="font-serif text-2xl text-ink">{titulo}</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">
        Esta pantalla todavía vive en el panel web. Se está pasando a la app; mientras tanto se abre en el navegador.
      </p>
      {SITIO_WEB && (
        <button
          onClick={() => window.open(`${SITIO_WEB}${ruta}`, "_blank")}
          className="mt-6 inline-flex items-center gap-2 rounded-full bg-ink px-6 py-2.5 text-sm uppercase tracking-widest text-cream hover:bg-gold-dark"
        >
          <ExternalLink className="h-4 w-4" /> Abrir en el navegador
        </button>
      )}
    </div>
  );
}
