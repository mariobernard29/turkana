// Reportes: las vistas del admin web tal cual (indicadores, piezas, cortes y
// movimientos), con los números leídos con la sesión de quien entró. Los PDF
// se arman en la app misma.
import { loadPieces, loadReport, resolveRange, type Range } from "@turkana/core/reports";
import { loadCuts, loadMovements, type CutFilters, type MovementFilters } from "@turkana/core/admin-reportes";
import { loadOpenSessions } from "@turkana/core/cash-report";
import { useLiveRefresh } from "@turkana/pos-ui/plataforma";
import { ReportsView } from "@/components/admin/reports-view";
import { PiecesView, type Search } from "@/components/admin/pieces-view";
import { CutsView } from "@/components/admin/cuts-view";
import { MovementsView } from "@/components/admin/movements-view";
import { db } from "../supabase";
import { Cargando, useDatos } from "./comun";

const leer = <K extends string>(params: URLSearchParams, claves: readonly K[]) => {
  const f: Partial<Record<K, string>> = {};
  for (const k of claves) { const v = params.get(k); if (v) f[k] = v; }
  return f;
};

export function Reportes({ params }: { params: URLSearchParams }) {
  useLiveRefresh(["orders", "payments"]);
  const range = (params.get("range") as Range | null) ?? "month";
  const desde = params.get("desde") ?? undefined;
  const hasta = params.get("hasta") ?? undefined;
  const periodo = resolveRange(range, desde, hasta);
  const { datos, error } = useDatos(() => loadReport(db, periodo.from, periodo.to), [params.toString()]);
  if (!datos) return <Cargando error={error} />;
  return <ReportsView r={datos} periodo={{ label: periodo.label }} range={range} desde={desde} hasta={hasta} />;
}

export function Piezas({ params }: { params: URLSearchParams }) {
  const f = leer(params, ["range", "desde", "hasta", "canal", "servicios"] as const) as Search;
  const periodo = resolveRange(f.range ?? "month", f.desde, f.hasta);
  const clave = params.toString();
  const { datos, error } = useDatos(
    () => loadPieces(db, periodo.from, periodo.to, { canal: f.canal || undefined, incluirServicios: f.servicios === "1" }),
    [clave],
  );
  if (!datos) return <Cargando error={error} />;
  return <PiecesView key={clave} f={f} r={datos} periodo={periodo} />;
}

export function Cortes({ params }: { params: URLSearchParams }) {
  useLiveRefresh(["cash_sessions"]);
  const f: CutFilters = leer(params, ["desde", "hasta", "lote"] as const);
  const clave = params.toString();
  const { datos, error } = useDatos(() => Promise.all([loadCuts(db, f), loadOpenSessions(db)]), [clave]);
  if (!datos) return <Cargando error={error} />;
  return <CutsView key={clave} data={datos[0]} open={datos[1]} filters={f} />;
}

export function Movimientos({ params }: { params: URLSearchParams }) {
  useLiveRefresh(["cash_movements"]);
  const f: MovementFilters = leer(params, ["tipo", "metodo", "desde", "hasta"] as const);
  const clave = params.toString();
  const { datos, error } = useDatos(() => loadMovements(db, f), [clave]);
  if (!datos) return <Cargando error={error} />;
  return <MovementsView key={clave} rows={datos} filters={f} />;
}
