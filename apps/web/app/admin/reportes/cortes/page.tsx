import { createAdminClient } from "@/lib/supabase/admin";
import { CutsView } from "@/components/admin/cuts-view";
import { loadOpenSessions } from "@/lib/cash-report";
import { loadCuts, type CutFilters } from "@turkana/core/admin-reportes";

export const dynamic = "force-dynamic";

export default async function CortesPage({ searchParams }: { searchParams: Promise<CutFilters> }) {
  const f = await searchParams;
  const db = createAdminClient();
  const [data, open] = await Promise.all([
    loadCuts(db, f).catch(() => ({ rows: [], names: {}, movs: {} })),
    loadOpenSessions(db).catch(() => []),
  ]);
  return <CutsView key={JSON.stringify(f)} data={data} open={open} filters={f} />;
}
