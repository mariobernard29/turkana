import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { PiercingDetailView } from "@/components/admin/piercing-detail-view";
import { loadPiercing } from "@turkana/core/admin-perforaciones";

export const dynamic = "force-dynamic";

export default async function PiercingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireStaff();
  const { id } = await params;
  const p = await loadPiercing(createAdminClient(), id).catch(() => null);
  if (!p) notFound();
  return <PiercingDetailView p={p} />;
}
