"use client";

// Monitor de movimientos de caja. La pintan la web y la caja de escritorio.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { formatStore } from "@/lib/dates";
import { formatMXN } from "@/lib/utils";
import { methodLabel, MOVEMENT_METHODS } from "@/lib/payments";
import { CASH_TYPE_LABEL, CASH_NEGATIVE_TYPES } from "@/lib/cash";
import { enviarFiltros } from "@/components/admin/filtros";
import type { MovementFilters, MovementRow } from "@turkana/core/admin-reportes";

// A qué apunta reference_id (los abonos ya no son "entradas" anónimas).
const REF_LABEL: Record<string, string> = {
  order: "Venta", layaway: "Apartado", credit: "Crédito", other: "Otro",
};

export function MovementsView({ rows, filters: f }: { rows: MovementRow[]; filters: MovementFilters }) {
  const router = useRouter();
  const inputCls = "rounded-lg border border-ink/15 bg-white px-3 py-2 text-sm outline-none focus:border-gold";

  return (
    <div>
      <Link href="/admin/reportes" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Reportes
      </Link>
      <h1 className="mb-1 text-3xl text-ink">Monitor de movimientos</h1>
      <p className="mb-6 text-sm text-muted">{rows.length} movimientos de caja</p>

      <form onSubmit={(e) => enviarFiltros(e, router, "/admin/reportes/movimientos")} className="mb-8 flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Tipo</label>
          <select name="tipo" defaultValue={f.tipo ?? ""} className={inputCls}>
            <option value="">Todos</option>
            {Object.entries(CASH_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Método</label>
          <select name="metodo" defaultValue={f.metodo ?? ""} className={inputCls}>
            <option value="">Todos</option>
            {MOVEMENT_METHODS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Desde</label>
          <input type="date" name="desde" defaultValue={f.desde ?? ""} className={inputCls} />
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Hasta</label>
          <input type="date" name="hasta" defaultValue={f.hasta ?? ""} className={inputCls} />
        </div>
        <button type="submit" className="rounded-full bg-ink px-6 py-2 text-sm uppercase tracking-widest text-cream hover:bg-gold-dark">Filtrar</button>
        {(f.tipo || f.metodo || f.desde || f.hasta) && <Link href="/admin/reportes/movimientos" className="px-2 py-2 text-sm text-muted hover:text-ink">Limpiar</Link>}
      </form>

      <div className="overflow-hidden rounded-2xl border border-ink/10 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-ink/10 text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-6 py-3 font-medium">Fecha</th>
              <th className="px-6 py-3 font-medium">Tipo</th>
              <th className="px-6 py-3 font-medium">Método</th>
              <th className="px-6 py-3 font-medium">Origen</th>
              <th className="px-6 py-3 font-medium">Notas</th>
              <th className="px-6 py-3 text-right font-medium">Monto</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="px-6 py-12 text-center text-muted">Sin movimientos</td></tr>}
            {rows.map((m) => (
              <tr key={m.id} className="border-b border-ink/5 last:border-0">
                <td className="px-6 py-3 text-muted">{formatStore(m.created_at)}</td>
                <td className="px-6 py-3 text-ink">{CASH_TYPE_LABEL[m.type] ?? m.type}</td>
                <td className="px-6 py-3 text-muted">{m.method ? methodLabel(m.method) : "—"}</td>
                <td className="px-6 py-3 text-muted">{m.reference_type ? REF_LABEL[m.reference_type] ?? m.reference_type : "—"}</td>
                <td className="px-6 py-3 text-muted">{m.notes ?? ""}</td>
                <td className={`px-6 py-3 text-right tabular-nums ${CASH_NEGATIVE_TYPES.includes(m.type) ? "text-red-600" : "text-ink"}`}>
                  {CASH_NEGATIVE_TYPES.includes(m.type) ? "−" : "+"}{formatMXN(m.amount_cents)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
