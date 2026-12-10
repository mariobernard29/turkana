// Pareja de app/admin/rewards/actions.ts para la caja de escritorio. Mandar el
// cupón por correo usa la llave de Resend, que sólo vive en el servidor: por
// ahora se hace desde el panel web.
import * as rw from "@turkana/core/admin-rewards";
import { ctx } from "../../../personal";

export async function createCoupon(input: rw.CouponInput) {
  return rw.createCoupon(ctx(), input);
}
export async function deleteCoupon(id: string) {
  return rw.deleteCoupon(ctx(), id);
}
export async function toggleCoupon(id: string, active: boolean) {
  return rw.toggleCoupon(ctx(), id, active);
}
export async function sendCouponToMembers(_couponId: string): Promise<{ ok: boolean; sent?: number; failed?: number; error?: string }> {
  return { ok: false, error: "Mandar el cupón por correo todavía se hace desde el panel web." };
}
