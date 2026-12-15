import { createAdminClient } from "@/lib/supabase/admin";
import { PiecesView, type Search } from "@/components/admin/pieces-view";
import { loadPieces, resolveRange } from "@/lib/reports";

export const dynamic = "force-dynamic";

export default async function PiecesReportPage({ searchParams }: { searchParams: Promise<Search> }) {
  const f = await searchParams;
  const periodo = resolveRange(f.range ?? "month", f.desde, f.hasta);
  const r = await loadPieces(createAdminClient(), periodo.from, periodo.to, {
    canal: f.canal || undefined,
    incluirServicios: f.servicios === "1",
  });
  return <PiecesView key={JSON.stringify(f)} f={f} r={r} periodo={periodo} />;
}
