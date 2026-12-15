import { createAdminClient } from "@/lib/supabase/admin";
import { MovementsView } from "@/components/admin/movements-view";
import { loadMovements, type MovementFilters } from "@turkana/core/admin-reportes";

export const dynamic = "force-dynamic";

export default async function MovementsPage({ searchParams }: { searchParams: Promise<MovementFilters> }) {
  const f = await searchParams;
  const rows = await loadMovements(createAdminClient(), f).catch(() => []);
  return <MovementsView key={JSON.stringify(f)} rows={rows} filters={f} />;
}
