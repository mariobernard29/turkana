// Clientes, apartados y créditos: las vistas del admin web tal cual, con los
// datos de core/admin-clientes leídos con la sesión de quien entró.
import { ChevronLeft } from "lucide-react";
import {
  loadCredits, loadCustomerCounts, loadCustomerDetail, loadCustomers, loadLayaways,
} from "@turkana/core/admin-clientes";
import { useLiveRefresh } from "@turkana/pos-ui/plataforma";
import { CustomersView } from "@/components/admin/customers-view";
import { CustomerDetailView } from "@/components/admin/customer-detail-view";
import { LayawaysManager } from "@/components/admin/layaways-manager";
import { CreditsManager } from "@/components/admin/credits-manager";
import Link from "../shims/next-link";
import { db } from "../supabase";
import { Cargando, useDatos } from "./comun";

const TABLAS = ["customers", "layaways", "credit_accounts", "orders"];

export function Clientes({ params }: { params: URLSearchParams }) {
  useLiveRefresh(TABLAS);
  const q = params.get("q") ?? undefined;
  const { datos, error } = useDatos(() => Promise.all([loadCustomers(db, q), loadCustomerCounts(db)]), [q ?? ""]);
  if (!datos) return <Cargando error={error} />;
  // key: al cambiar la búsqueda, el campo arranca con el texto nuevo.
  return <CustomersView key={q ?? ""} customers={datos[0]} counts={datos[1]} q={q} />;
}

export function Cliente({ id }: { id: string }) {
  useLiveRefresh(TABLAS);
  // Envuelto: useDatos usa null para "cargando" y el cliente puede no existir.
  const { datos, error } = useDatos(() => loadCustomerDetail(db, id).then((d) => ({ d })), [id]);
  if (!datos) return <Cargando error={error} />;
  if (!datos.d) return <p className="text-sm text-muted">Ese cliente ya no existe.</p>;
  return <CustomerDetailView {...datos.d} />;
}

function Volver() {
  return (
    <Link href="/admin/clientes" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
      <ChevronLeft className="h-4 w-4" /> Clientes
    </Link>
  );
}

export function Apartados() {
  useLiveRefresh(["layaways", "layaway_payments"]);
  const { datos: rows, error } = useDatos(() => loadLayaways(db), []);
  if (!rows) return <Cargando error={error} />;
  const active = rows.filter((r) => r.status === "active").length;
  return (
    <div>
      <Volver />
      <h1 className="mb-1 text-3xl text-ink">Apartados</h1>
      <p className="mb-6 text-sm text-muted">{active} activos · {rows.length} en total</p>
      <LayawaysManager rows={rows} />
    </div>
  );
}

export function Creditos() {
  useLiveRefresh(["credit_accounts", "credit_transactions"]);
  const { datos: rows, error } = useDatos(() => loadCredits(db), []);
  if (!rows) return <Cargando error={error} />;
  const withBalance = rows.filter((r) => r.balance > 0).length;
  return (
    <div>
      <Volver />
      <h1 className="mb-1 text-3xl text-ink">Créditos</h1>
      <p className="mb-6 text-sm text-muted">{withBalance} con saldo deudor · {rows.length} cuentas</p>
      <CreditsManager rows={rows} />
    </div>
  );
}
