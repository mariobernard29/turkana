// Turkana Rewards: el administrador de cupones de la web tal cual.
import { loadRewards } from "@turkana/core/admin-rewards";
import { useLiveRefresh } from "@turkana/pos-ui/plataforma";
import { RewardsManager } from "@/components/admin/rewards-manager";
import { db } from "../supabase";
import { Cargando, useDatos } from "./comun";

export function Rewards() {
  useLiveRefresh(["coupons"]);
  const { datos, error } = useDatos(() => loadRewards(db), []);
  if (!datos) return <Cargando error={error} />;
  return (
    <div>
      <h1 className="mb-1 text-3xl text-ink">Turkana Rewards</h1>
      <p className="mb-8 text-sm text-muted">Cupones de descuento y miembros del programa</p>
      <RewardsManager coupons={datos.coupons} members={datos.members} products={datos.products} />
    </div>
  );
}
