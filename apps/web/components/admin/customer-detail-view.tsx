"use client";

// La ficha de un cliente: contacto, apartados, créditos y ventas. La pintan la
// web y la caja de escritorio con los datos de core/admin-clientes.
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { formatStoreDate } from "@/lib/dates";
import { formatMXN } from "@/lib/utils";
import { ORDER_STATUS_LABEL, ORDER_STATUS_STYLE } from "@/lib/orders";
import type { CustomerDetail } from "@turkana/core/admin-clientes";
import { LayawaysManager } from "@/components/admin/layaways-manager";
import { CreditsManager } from "@/components/admin/credits-manager";

export function CustomerDetailView({ customer, orders, layRows, credRows }: CustomerDetail) {
  return (
    <div>
      <Link href="/admin/clientes" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Clientes
      </Link>
      <h1 className="mb-8 text-3xl text-ink">{customer.full_name}</h1>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Lateral */}
        <div className="space-y-6">
          <Card title="Contacto">
            <p className="text-ink">{customer.email ?? "Sin email"}</p>
            <p className="text-muted">{customer.phone ?? "Sin teléfono"}</p>
          </Card>
          {(customer.customer_addresses ?? []).length > 0 && (
            <Card title="Direcciones">
              {(customer.customer_addresses ?? []).map((a, i) => (
                <p key={i} className="text-muted">{a.street} {a.ext_number}, {[a.city, a.state, a.postal_code].filter(Boolean).join(", ")}</p>
              ))}
            </Card>
          )}
        </div>

        {/* Principal */}
        <div className="space-y-8 lg:col-span-2">
          <section>
            <h2 className="mb-3 text-lg text-ink">Apartados</h2>
            <LayawaysManager rows={layRows} showCustomer={false} />
          </section>

          <section>
            <h2 className="mb-3 text-lg text-ink">Créditos</h2>
            <CreditsManager rows={credRows} showCustomer={false} />
          </section>

          <section className="overflow-hidden rounded-2xl border border-ink/10 bg-white shadow-sm">
            <h2 className="border-b border-ink/10 px-6 py-4 text-lg text-ink">Ventas</h2>
            {orders.length === 0 ? (
              <p className="p-6 text-sm text-muted">Sin ventas.</p>
            ) : (
              <table className="w-full text-left text-sm">
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} className="border-b border-ink/5 last:border-0 hover:bg-cream/50">
                      <td className="px-6 py-3"><Link href={`/admin/ventas/${o.id}`} className="text-ink hover:text-gold">{o.order_number}</Link></td>
                      <td className="px-6 py-3 text-muted">{formatStoreDate(o.created_at)}</td>
                      <td className="px-6 py-3 text-muted">{o.channel === "pos" ? "POS" : "Online"}</td>
                      <td className="px-6 py-3"><span className={`rounded-full px-2.5 py-1 text-xs ${ORDER_STATUS_STYLE[o.status] ?? ""}`}>{ORDER_STATUS_LABEL[o.status] ?? o.status}</span></td>
                      <td className="px-6 py-3 text-right text-ink">{formatMXN(o.total_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-ink/10 bg-white p-6 text-sm shadow-sm">
      <h2 className="mb-3 text-xs uppercase tracking-wider text-muted">{title}</h2>
      <div className="space-y-1">{children}</div>
    </section>
  );
}
