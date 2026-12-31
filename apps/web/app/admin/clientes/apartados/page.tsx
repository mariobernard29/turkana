import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadLayaways } from "@turkana/core/admin-clientes";
import { LayawaysManager, type LayawayRow } from "@/components/admin/layaways-manager";

export const dynamic = "force-dynamic";

async function load(): Promise<LayawayRow[]> {
  return loadLayaways(createAdminClient()).catch(() => []);
}

export default async function ApartadosPage() {
  const rows = await load();
  const active = rows.filter((r) => r.status === "active").length;
  return (
    <div>
      <Link href="/admin/clientes" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Clientes
      </Link>
      <h1 className="mb-1 text-3xl text-ink">Apartados</h1>
      <p className="mb-6 text-sm text-muted">{active} activos · {rows.length} en total</p>
      <LayawaysManager rows={rows} />
    </div>
  );
}
