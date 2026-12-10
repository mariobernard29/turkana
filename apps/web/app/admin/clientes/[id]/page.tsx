import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { CustomerDetailView } from "@/components/admin/customer-detail-view";
import { loadCustomerDetail } from "@turkana/core/admin-clientes";

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await loadCustomerDetail(createAdminClient(), id).catch(() => null);
  if (!detail) notFound();
  return <CustomerDetailView {...detail} />;
}
