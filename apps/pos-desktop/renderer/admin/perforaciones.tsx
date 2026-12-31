// Perforaciones: las vistas del admin web tal cual, con los datos de
// core/admin-perforaciones leídos con la sesión de quien entró.
import { ChevronLeft } from "lucide-react";
import { loadPiercing, loadPiercings, type PiercingFilters } from "@turkana/core/admin-perforaciones";
import { useLiveRefresh } from "@turkana/pos-ui/plataforma";
import { PiercingsView } from "@/components/admin/piercings-view";
import { PiercingDetailView } from "@/components/admin/piercing-detail-view";
import { PiercingForm } from "@/components/admin/piercing-form";
import Link from "../shims/next-link";
import { db } from "../supabase";
import { Cargando, useDatos } from "./comun";

export function Perforaciones({ params }: { params: URLSearchParams }) {
  useLiveRefresh(["piercings"]);
  const f: PiercingFilters = {};
  for (const k of ["q", "desde", "hasta", "seg"] as const) { const v = params.get(k); if (v) f[k] = v; }
  const clave = params.toString();
  const { datos, error } = useDatos(() => loadPiercings(db, f), [clave]);
  if (!datos) return <Cargando error={error} />;
  return <PiercingsView key={clave} rows={datos} filters={f} />;
}

export function Perforacion({ id }: { id: string }) {
  useLiveRefresh(["piercings"]);
  const { datos, error } = useDatos(() => loadPiercing(db, id).then((p) => ({ p })), [id]);
  if (!datos) return <Cargando error={error} />;
  if (!datos.p) return <p className="text-sm text-muted">Esa perforación ya no existe.</p>;
  return <PiercingDetailView p={datos.p} />;
}

export function PerforacionNueva() {
  return (
    <div>
      <Link href="/admin/perforaciones" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Perforaciones
      </Link>
      <h1 className="mb-1 text-3xl text-ink">Nueva perforación</h1>
      <p className="mb-6 text-sm text-muted">Registra los datos del cliente y en qué parte de la oreja se colocó el arete.</p>
      <PiercingForm />
    </div>
  );
}
