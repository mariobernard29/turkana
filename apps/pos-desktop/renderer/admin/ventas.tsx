// Ventas: la lista con filtros y el detalle con su ticket. Cancelar y corregir
// formas de pago se hace aquí (la base lo resuelve en una transacción, 0046);
// cambiar el estado, correos y guías al cliente siguen en el panel web porque
// mandan correo con la llave de Resend.
import { useState } from "react";
import { ChevronLeft, ExternalLink, Printer } from "lucide-react";
import { loadOrder, loadOrders, pick, receiptFromOrder, type OrderFilters } from "@turkana/core/admin-ventas";
import { ORDER_STATUS_LABEL, ORDER_STATUS_STYLE } from "@turkana/core/orders";
import { formatStore, formatStoreDate } from "@turkana/core/dates";
import { methodLabel } from "@turkana/core/payments";
import { formatMXN } from "@turkana/core/utils";
import { printReceipt } from "@turkana/pos-ui/print-direct";
import { Link, useLiveRefresh } from "@turkana/pos-ui/plataforma";
import { db } from "../supabase";
import { navegar } from "../eventos";
import { Cargando, SITIO_WEB, useDatos } from "./comun";
import { isAdminRole } from "@turkana/core/admin-ajustes";
import { SaleAdminActions } from "@/components/admin/sale-admin-actions";

const inputCls = "rounded-lg border border-ink/15 bg-white px-3 py-2 text-sm outline-none focus:border-gold";

export function Ventas({ params }: { params: URLSearchParams }) {
  useLiveRefresh(["orders"]);
  const f: OrderFilters = {
    canal: params.get("canal") ?? undefined,
    desde: params.get("desde") ?? undefined,
    hasta: params.get("hasta") ?? undefined,
    folio: params.get("folio") ?? undefined,
  };
  const clave = params.toString();
  const { datos: orders, error } = useDatos(() => loadOrders(db, f), [clave]);
  const [borrador, setBorrador] = useState<OrderFilters>(f);

  const filtrar = (e: React.FormEvent) => {
    e.preventDefault();
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(borrador)) if (v) q.set(k, v);
    navegar(`/admin/ventas${q.size ? `?${q}` : ""}`);
  };

  return (
    <div>
      <h1 className="mb-1 text-3xl text-ink">Ventas</h1>
      <p className="mb-6 text-sm text-muted">{orders ? `${orders.length} ventas` : " "}</p>

      <form onSubmit={filtrar} className="mb-8 flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Folio</label>
          <input value={borrador.folio ?? ""} onChange={(e) => setBorrador({ ...borrador, folio: e.target.value })} placeholder="TK-…" className={`${inputCls} w-36 uppercase`} />
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Canal</label>
          <select value={borrador.canal ?? ""} onChange={(e) => setBorrador({ ...borrador, canal: e.target.value })} className={inputCls}>
            <option value="">Todos</option>
            <option value="pos">POS (tienda)</option>
            <option value="ecommerce">En línea</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Desde</label>
          <input type="date" value={borrador.desde ?? ""} onChange={(e) => setBorrador({ ...borrador, desde: e.target.value })} className={inputCls} />
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Hasta</label>
          <input type="date" value={borrador.hasta ?? ""} onChange={(e) => setBorrador({ ...borrador, hasta: e.target.value })} className={inputCls} />
        </div>
        <button type="submit" className="rounded-full bg-ink px-6 py-2 text-sm uppercase tracking-widest text-cream hover:bg-gold-dark">Filtrar</button>
        {clave && (
          <button type="button" onClick={() => { setBorrador({}); navegar("/admin/ventas"); }} className="px-2 py-2 text-sm text-muted hover:text-ink">Limpiar</button>
        )}
      </form>

      {!orders ? <Cargando error={error} /> : orders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-ink/15 bg-white p-16 text-center">
          <p className="font-serif text-xl text-ink">No hay ventas con esos filtros</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-ink/10 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-ink/10 text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-6 py-4 font-medium">Folio</th>
                <th className="px-6 py-4 font-medium">Fecha</th>
                <th className="px-6 py-4 font-medium">Cliente</th>
                <th className="px-6 py-4 font-medium">Canal</th>
                <th className="px-6 py-4 font-medium">Total</th>
                <th className="px-6 py-4 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} onClick={() => navegar(`/admin/ventas/${o.id}`)} className="cursor-pointer border-b border-ink/5 last:border-0 hover:bg-cream/50">
                  <td className="px-6 py-4 text-ink">{o.order_number}</td>
                  <td className="px-6 py-4 text-muted">{formatStoreDate(o.created_at, { day: "2-digit", month: "short", year: "numeric" })}</td>
                  <td className="px-6 py-4 text-ink">{pick(o.customers)?.full_name ?? "—"}</td>
                  <td className="px-6 py-4 text-muted">{o.channel === "pos" ? "POS" : "Online"}</td>
                  <td className="px-6 py-4 text-ink">{formatMXN(o.total_cents)}</td>
                  <td className="px-6 py-4">
                    <span className={`rounded-full px-3 py-1 text-xs ${ORDER_STATUS_STYLE[o.status] ?? ""}`}>{ORDER_STATUS_LABEL[o.status] ?? o.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function Venta({ id, rol }: { id: string; rol: string | null }) {
  useLiveRefresh(["orders"]);
  const { datos, error } = useDatos(() => loadOrder(db, id), [id]);
  const [aviso, setAviso] = useState<string | null>(null);
  if (datos === null) return <Cargando error={error} />;
  const order = datos;
  const customer = pick(order.customers);
  const addr = pick(order.shipping_address);

  const reimprimir = async () => {
    const r = await printReceipt(receiptFromOrder(order));
    setAviso(r.fallback ? "Salió por la impresora de Windows." : "Ticket reimpreso.");
  };

  return (
    <div>
      <Link href="/admin/ventas" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Ventas
      </Link>

      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl text-ink">{order.order_number}</h1>
          <p className="mt-1 text-sm text-muted">{formatStore(order.created_at)} · {order.channel === "pos" ? "POS" : "Online"}</p>
        </div>
        <div className="flex items-center gap-3">
          {aviso && <span className="text-xs text-emerald-700">{aviso}</span>}
          <button onClick={() => void reimprimir()} className="inline-flex items-center gap-2 rounded-full border border-ink/15 px-4 py-2 text-sm text-ink hover:border-gold">
            <Printer className="h-4 w-4" /> Reimprimir ticket
          </button>
          <span className={`rounded-full px-4 py-1.5 text-sm ${ORDER_STATUS_STYLE[order.status] ?? ""}`}>{ORDER_STATUS_LABEL[order.status] ?? order.status}</span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="overflow-hidden rounded-2xl border border-ink/10 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-ink/10 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-6 py-3 font-medium">Producto</th>
                  <th className="px-6 py-3 font-medium">Cant.</th>
                  <th className="px-6 py-3 font-medium">Precio</th>
                  <th className="px-6 py-3 font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {(order.order_items ?? []).map((it, i) => (
                  <tr key={i} className="border-b border-ink/5 last:border-0">
                    <td className="px-6 py-3"><p className="text-ink">{it.name}</p><p className="text-xs text-muted">{it.sku}</p></td>
                    <td className="px-6 py-3 text-muted">{it.quantity}</td>
                    <td className="px-6 py-3 text-muted">{formatMXN(it.unit_price_cents)}</td>
                    <td className="px-6 py-3 text-ink">{formatMXN(it.total_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="space-y-1.5 border-t border-ink/10 p-6 text-sm">
              <Fila label="Subtotal" value={formatMXN(order.subtotal_cents)} />
              {order.discount_cents > 0 && <Fila label="Descuento" value={`−${formatMXN(order.discount_cents)}`} />}
              <Fila label="Envío" value={order.shipping_cents === 0 ? "Gratis" : formatMXN(order.shipping_cents)} />
              <Fila label="IVA (16%)" value={formatMXN(order.tax_cents)} />
              <div className="flex justify-between border-t border-ink/10 pt-2 text-base text-ink">
                <span>Total</span><span className="font-semibold tabular-nums">{formatMXN(order.total_cents)}</span>
              </div>
              {order.rewards_earned_cents > 0 && <p className="pt-1 text-xs text-gold">Rewards acreditados: {formatMXN(order.rewards_earned_cents)}</p>}
            </div>
          </section>

          {/* Cancelar / corregir pagos: sólo admins y sólo ventas de tienda activas */}
          {isAdminRole(rol) && order.channel === "pos" && order.status !== "cancelled" && (
            <SaleAdminActions
              orderId={order.id}
              orderNumber={order.order_number}
              totalCents={order.total_cents}
              payments={(order.payments ?? [])
                .filter((p) => p.status === "completed")
                .map((p) => ({ method: p.method, amount_cents: p.amount_cents }))}
            />
          )}

          <section className="rounded-2xl border border-ink/10 bg-white p-6">
            <h2 className="mb-2 text-lg text-ink">Estado y correos</h2>
            <p className="text-sm text-muted">Cambiar el estado de un pedido en línea o mandar correos y guías al cliente todavía se hace en el panel web.</p>
            {SITIO_WEB && (
              <button onClick={() => window.open(`${SITIO_WEB}/admin/ventas/${order.id}`, "_blank")} className="mt-4 inline-flex items-center gap-2 rounded-full border border-ink/15 px-4 py-2 text-sm text-ink hover:border-gold">
                <ExternalLink className="h-4 w-4" /> Abrir en el navegador
              </button>
            )}
          </section>
        </div>

        <div className="space-y-6">
          <Tarjeta titulo="Cliente">
            <p className="text-ink">{customer?.full_name ?? "—"}</p>
            {customer?.email && <p className="text-muted">{customer.email}</p>}
            {customer?.phone && <p className="text-muted">{customer.phone}</p>}
          </Tarjeta>
          {addr && (
            <Tarjeta titulo="Envío">
              <p className="text-ink">{addr.street} {addr.ext_number}{addr.int_number ? ` int. ${addr.int_number}` : ""}</p>
              <p className="text-muted">{[addr.neighborhood, addr.postal_code].filter(Boolean).join(", ")}</p>
              <p className="text-muted">{[addr.city, addr.state].filter(Boolean).join(", ")}</p>
              {addr.references_note && <p className="mt-1 text-xs text-muted">Ref: {addr.references_note}</p>}
            </Tarjeta>
          )}
          <Tarjeta titulo="Pagos">
            {(order.payments ?? []).length === 0 ? <p className="text-muted">Sin pagos registrados</p> : order.payments.map((p, i) => (
              <div key={i} className="flex justify-between">
                <span className="text-muted">{methodLabel(p.method)}</span>
                <span className="text-ink">{formatMXN(p.amount_cents)}<span className="ml-2 text-xs text-muted">{p.status}</span></span>
              </div>
            ))}
          </Tarjeta>
        </div>
      </div>
    </div>
  );
}

function Fila({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between text-muted"><span>{label}</span><span className="text-ink">{value}</span></div>;
}

function Tarjeta({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-ink/10 bg-white p-6 text-sm">
      <h2 className="mb-3 text-xs uppercase tracking-wider text-muted">{titulo}</h2>
      <div className="space-y-1">{children}</div>
    </section>
  );
}
