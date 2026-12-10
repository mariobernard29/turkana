import { createAdminClient } from "@/lib/supabase/admin";
import { PiercingsView } from "@/components/admin/piercings-view";
import { loadPiercings, type PiercingFilters } from "@turkana/core/admin-perforaciones";

export const dynamic = "force-dynamic";

export default async function PiercingsPage({
  searchParams,
}: {
  searchParams: Promise<PiercingFilters>;
}) {
  const f = await searchParams;
  const rows = await loadPiercings(createAdminClient(), f).catch(() => []);
  // key: al cambiar los filtros, el formulario arranca con los nuevos valores.
  return <PiercingsView key={JSON.stringify(f)} rows={rows} filters={f} />;
}
