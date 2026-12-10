// Pareja de app/admin/clientes/actions.ts para la caja de escritorio: la misma
// lógica de core, con la sesión de quien entró y bajo la RLS. Cancelar un
// apartado va por pos_layaway_cancel (migración 0044), en una transacción.
import * as c from "@turkana/core/admin-clientes";
import { ctx } from "../../../personal";

export async function cancelLayaway(layawayId: string) {
  return c.cancelLayawayRpc(ctx(), layawayId);
}
export async function setCreditLimit(accountId: string, limitPesos: number) {
  return c.setCreditLimit(ctx(), accountId, limitPesos);
}
export async function toggleCreditStatus(accountId: string, status: "active" | "suspended") {
  return c.toggleCreditStatus(ctx(), accountId, status);
}
