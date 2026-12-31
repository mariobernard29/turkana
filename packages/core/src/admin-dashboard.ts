// El dashboard del panel admin: los números del día y los avisos operativos.
// Recibe el cliente de Supabase (llave de servicio en la web, sesión del
// personal en la caja de escritorio).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { businessRange, formatStore } from "./dates";
import { loadOpenSessions, type OpenSession } from "./cash-report";

type DB = SupabaseClient<Database>;
type Tabla = keyof Database["public"]["Tables"];

/** Los estados de una orden que cuentan como venta cobrada. */
export const PAID = ["paid", "preparing", "shipped", "completed", "delivered"];

// Cada consulta se aísla para que una tabla faltante no tire el dashboard.
const safe = async <T,>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn();
  } catch {
    return fallback;
  }
};

export type Kpis = {
  salesToday: number; pendingOnline: number; outOfStock: number;
  layaways: number; credits: number; activeProducts: number;
};

export async function loadKpis(db: DB): Promise<Kpis> {
  // El día del negocio, no el del reloj de quien pregunta.
  const { from, to } = businessRange("day");

  const salesToday = await safe(async () => {
    const { data } = await db
      .from("orders").select("total_cents")
      .in("status", PAID).is("deleted_at", null)
      .gte("created_at", from.toISOString()).lt("created_at", to.toISOString());
    const rows = (data ?? []) as unknown as { total_cents: number }[];
    return rows.reduce((s, o) => s + (o.total_cents ?? 0), 0);
  }, 0);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const count = (table: Tabla, build: (q: any) => any) =>
    safe(async () => {
      const { count } = await build(db.from(table).select("*", { count: "exact", head: true }));
      return (count as number | null) ?? 0;
    }, 0);

  const [pendingOnline, outOfStock, layaways, credits, activeProducts] = await Promise.all([
    count("orders", (q) => q.eq("channel", "ecommerce").eq("status", "pending")),
    count("stock_levels", (q) => q.eq("quantity", 0)),
    count("layaways", (q) => q.eq("status", "active")),
    count("credit_accounts", (q) => q.gt("balance_cents", 0)),
    count("products", (q) => q.eq("status", "active").is("deleted_at", null)),
  ]);

  return { salesToday, pendingOnline, outOfStock, layaways, credits, activeProducts };
}

export type Alert = { icon: "clock" | "printer" | "warn"; text: string; href: string; cta: string };

// Avisos operativos: cosas que alguien tiene que ir a arreglar hoy. Nacen de dos
// incidentes reales — un turno que se quedó 31 horas abierto, y una cola de
// impresión que nadie podía vaciar.
export async function loadAlerts(db: DB): Promise<Alert[]> {
  const out: Alert[] = [];

  const maxHours = await safe(async () => {
    const { data } = await db.from("app_settings").select("value").eq("key", "session_max_hours").maybeSingle();
    return parseInt((data as { value?: string } | null)?.value ?? "", 10) || 12;
  }, 12);

  const open = await safe(() => loadOpenSessions(db), [] as OpenSession[]);
  for (const s of open) {
    const hours = Math.floor((Date.now() - new Date(s.openedAt).getTime()) / 3_600_000);
    if (hours < maxHours) continue;
    out.push({
      icon: "clock",
      text: `El turno de ${s.cashier} en ${s.registerName} lleva ${hours} horas abierto (desde ${formatStore(s.openedAt)}). Su dinero todavía no está en ningún corte.`,
      href: "/admin/reportes/cortes",
      cta: "Ver cortes",
    });
  }

  const printers = await safe(async () => {
    const { data } = await db.from("printers").select("id, name, last_seen_at").eq("is_active", true);
    return (data ?? []) as unknown as { id: string; name: string; last_seen_at: string | null }[];
  }, []);
  for (const p of printers) {
    const seen = p.last_seen_at ? Date.now() - new Date(p.last_seen_at).getTime() : Infinity;
    if (seen < 90_000) continue;
    out.push({
      icon: "printer",
      text: `${p.name} no está respondiendo${p.last_seen_at ? ` desde ${formatStore(p.last_seen_at)}` : ""}. Los tickets están saliendo por el diálogo del navegador; se puede cobrar y cerrar turno igual.`,
      href: "/admin/ajustes/impresoras",
      cta: "Revisar impresora",
    });
  }

  const failed = await safe(async () => {
    const { count } = await db.from("print_jobs").select("id", { count: "exact", head: true })
      .in("status", ["error", "pending", "printing"]);
    return count ?? 0;
  }, 0);
  if (failed > 0) {
    out.push({
      icon: "warn",
      text: `Hay ${failed} ticket(s) que no han salido de la cola de impresión.`,
      href: "/admin/ajustes/impresoras",
      cta: "Ver la cola",
    });
  }

  return out;
}
