import { createAdminClient } from "@/lib/supabase/admin";
import { ReportsView } from "@/components/admin/reports-view";
import { loadReport, resolveRange, type Range } from "@/lib/reports";

export const dynamic = "force-dynamic";

type Search = { range?: Range; desde?: string; hasta?: string };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { range = "month", desde, hasta } = await searchParams;
  const periodo = resolveRange(range, desde, hasta);
  const r = await loadReport(createAdminClient(), periodo.from, periodo.to);
  return <ReportsView r={r} periodo={{ label: periodo.label }} range={range} desde={desde} hasta={hasta} />;
}
