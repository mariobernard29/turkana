"use client";

// La lista de perforaciones. La pintan la web (app/admin/perforaciones/page.tsx)
// y la caja de escritorio, con los datos de core/admin-perforaciones.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import {
  FOLLOWUP_LABEL,
  FOLLOWUP_STYLE,
  followupState,
  sanitizeSpots,
  spotsSummary,
} from "@/lib/piercings";
import type { PiercingFilters, PiercingListRow } from "@turkana/core/admin-perforaciones";

function customer(c: PiercingListRow["customers"]) {
  return (Array.isArray(c) ? c[0] : c) ?? null;
}

export function PiercingsView({ rows, filters: f }: { rows: PiercingListRow[]; filters: PiercingFilters }) {
  const router = useRouter();
  const inputCls = "rounded-lg border border-ink/15 bg-white px-3 py-2 text-sm outline-none focus:border-gold";
  const hasFilters = Boolean(f.q || f.desde || f.hasta || f.seg);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="mb-1 text-3xl text-ink">Perforaciones</h1>
          <p className="text-sm text-muted">{rows.length} perforaciones</p>
        </div>
        <Link
          href="/admin/perforaciones/nueva"
          className="flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm uppercase tracking-widest text-cream transition-colors hover:bg-gold-dark"
        >
          <Plus className="h-4 w-4" /> Nueva perforación
        </Link>
      </div>

      {/* Buscador + filtros */}
      <form
        className="mb-8 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const q = new URLSearchParams();
          for (const [k, v] of new FormData(e.currentTarget)) if (typeof v === "string" && v) q.set(k, v);
          router.push(`/admin/perforaciones${q.size ? `?${q}` : ""}`);
        }}
      >
        <div className="min-w-[16rem] flex-1">
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Buscar</label>
          <input
            type="search"
            name="q"
            defaultValue={f.q ?? ""}
            placeholder="Folio, nombre o teléfono"
            className={`${inputCls} w-full`}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Desde</label>
          <input type="date" name="desde" defaultValue={f.desde ?? ""} className={inputCls} />
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Hasta</label>
          <input type="date" name="hasta" defaultValue={f.hasta ?? ""} className={inputCls} />
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Seguimiento</label>
          <select name="seg" defaultValue={f.seg ?? ""} className={inputCls}>
            <option value="">Todos</option>
            <option value="semanal">Semanal pendiente</option>
            <option value="mensual">Mensual pendiente</option>
            <option value="corriente">Al corriente</option>
          </select>
        </div>
        <button
          type="submit"
          className="rounded-full bg-ink px-6 py-2 text-sm uppercase tracking-widest text-cream hover:bg-gold-dark"
        >
          Filtrar
        </button>
        {hasFilters && (
          <Link href="/admin/perforaciones" className="px-2 py-2 text-sm text-muted hover:text-ink">
            Limpiar
          </Link>
        )}
      </form>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-ink/15 bg-white p-16 text-center">
          <p className="font-serif text-xl text-ink">
            {hasFilters ? "Sin resultados" : "Aún no hay perforaciones"}
          </p>
          <p className="mt-2 text-sm text-muted">
            {hasFilters
              ? "Prueba con otro término o limpia los filtros."
              : "Registra la primera perforación para llevar su seguimiento."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-ink/10 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-ink/10 text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-6 py-4 font-medium">Folio</th>
                <th className="px-6 py-4 font-medium">Fecha</th>
                <th className="px-6 py-4 font-medium">Cliente</th>
                <th className="px-6 py-4 font-medium">Teléfono</th>
                <th className="px-6 py-4 font-medium">Puntos</th>
                <th className="px-6 py-4 font-medium">Lote</th>
                <th className="px-6 py-4 font-medium">Seguimiento</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const c = customer(p.customers);
                const state = followupState(p);
                return (
                  <tr key={p.id} className="border-b border-ink/5 last:border-0 hover:bg-cream/50">
                    <td className="px-6 py-4">
                      <Link href={`/admin/perforaciones/${p.id}`} className="text-ink hover:text-gold">
                        {p.folio}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-6 py-4 text-muted">
                      {new Date(`${p.performed_at}T12:00:00Z`).toLocaleDateString("es-MX", {
                        day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
                      })}
                    </td>
                    <td className="px-6 py-4 text-ink">{c?.full_name ?? "—"}</td>
                    <td className="px-6 py-4 text-muted">{c?.phone ?? "—"}</td>
                    <td className="px-6 py-4 text-muted">{spotsSummary(sanitizeSpots(p.spots))}</td>
                    <td className="px-6 py-4 text-muted">{p.batch_number ?? "—"}</td>
                    <td className="px-6 py-4">
                      <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs ${FOLLOWUP_STYLE[state]}`}>
                        {FOLLOWUP_LABEL[state]}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
