import Link from "next/link";
import { LiveRefresh } from "@/components/live-refresh";
import { AlertTriangle, Clock, Printer } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { KpiCard } from "@/components/admin/kpi-card";
import { formatMXN } from "@/lib/utils";
import { loadAlerts, loadKpis } from "@turkana/core/admin-dashboard";

const ICON = { clock: Clock, printer: Printer, warn: AlertTriangle };

export default async function DashboardPage() {
  const db = createAdminClient();
  const [k, alerts] = await Promise.all([loadKpis(db), loadAlerts(db)]);

  return (
    <div>
      <LiveRefresh tables={["orders", "products", "product_variants", "stock_levels", "cash_sessions", "print_jobs"]} />
      <h1 className="mb-1 text-3xl text-ink">Dashboard</h1>
      <p className="mb-8 text-sm text-muted">Resumen ejecutivo de Turkana Jewelry</p>

      {alerts.length > 0 && (
        <div className="mb-8 space-y-2">
          {alerts.map((a, i) => {
            const Icon = ICON[a.icon];
            return (
              <div
                key={i}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5"
              >
                <Icon className="h-4 w-4 shrink-0 text-amber-700" />
                <p className="min-w-[240px] flex-1 text-sm text-amber-900">{a.text}</p>
                <Link
                  href={a.href}
                  className="rounded-full border border-amber-300 px-3 py-1.5 text-xs text-amber-900 transition-colors hover:border-amber-500"
                >
                  {a.cta}
                </Link>
              </div>
            );
          })}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard label="Ventas hoy" value={formatMXN(k.salesToday)} hint="Día del negocio, hora de Los Mochis" />
        <KpiCard label="Pedidos online pendientes" value={String(k.pendingOnline)} />
        <KpiCard label="Productos activos" value={String(k.activeProducts)} />
        <KpiCard label="Productos agotados" value={String(k.outOfStock)} />
        <KpiCard label="Apartados pendientes" value={String(k.layaways)} />
        <KpiCard label="Créditos pendientes" value={String(k.credits)} />
      </div>
    </div>
  );
}
