import { createAdminClient } from "@/lib/supabase/admin";
import { RewardsManager } from "@/components/admin/rewards-manager";
import { loadRewards } from "@turkana/core/admin-rewards";

export const dynamic = "force-dynamic";

export default async function AdminRewardsPage() {
  const { coupons, members, products } = await loadRewards(createAdminClient())
    .catch(() => ({ coupons: [], members: [], products: [] }));
  return (
    <div>
      <h1 className="mb-1 text-3xl text-ink">Turkana Rewards</h1>
      <p className="mb-8 text-sm text-muted">Cupones de descuento y miembros del programa</p>
      <RewardsManager coupons={coupons} members={members} products={products} />
    </div>
  );
}
