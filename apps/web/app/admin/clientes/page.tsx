import { createAdminClient } from "@/lib/supabase/admin";
import { CustomersView } from "@/components/admin/customers-view";
import { loadCustomerCounts, loadCustomers } from "@turkana/core/admin-clientes";

export const dynamic = "force-dynamic";

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const db = createAdminClient();
  const [customers, counts] = await Promise.all([
    loadCustomers(db, q).catch(() => []),
    loadCustomerCounts(db).catch(() => ({ layaways: 0, credits: 0 })),
  ]);
  return <CustomersView customers={customers} counts={counts} q={q} />;
}
