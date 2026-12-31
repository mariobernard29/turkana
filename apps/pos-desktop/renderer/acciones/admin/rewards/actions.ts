// Pareja de app/admin/rewards/actions.ts para la caja de escritorio. El cupón por
// correo lo arma y lo manda la Edge Function `notify` (plantilla rewards_coupon,
// el mismo HTML que el panel web), uno por miembro.
import * as rw from "@turkana/core/admin-rewards";
import { ctx } from "../../../personal";
import { SUPABASE_URL } from "../../../supabase";
import { mandarCorreo } from "../../../funciones";

export async function createCoupon(input: rw.CouponInput) {
  return rw.createCoupon(ctx(), input);
}
export async function deleteCoupon(id: string) {
  return rw.deleteCoupon(ctx(), id);
}
export async function toggleCoupon(id: string, active: boolean) {
  return rw.toggleCoupon(ctx(), id, active);
}
export async function sendCouponToMembers(couponId: string): Promise<{ ok: boolean; sent?: number; failed?: number; error?: string }> {
  const { db } = ctx();
  const { data: c } = await db.from("coupons")
    .select("code, type, discount_kind, discount_value, product_id, products(name)")
    .eq("id", couponId).maybeSingle();
  const cupon = c as unknown as {
    code: string; type: "order" | "product"; discount_kind: "percent" | "amount"; discount_value: number;
    product_id: string | null; products: { name: string } | { name: string }[] | null;
  } | null;
  if (!cupon) return { ok: false, error: "Cupón no encontrado" };

  let productImage: string | null = null;
  let productName: string | null = null;
  if (cupon.type === "product" && cupon.product_id) {
    const prod = Array.isArray(cupon.products) ? cupon.products[0] : cupon.products;
    productName = prod?.name ?? null;
    const { data: imgs } = await db.from("product_images").select("storage_path, position")
      .eq("product_id", cupon.product_id).order("position").limit(1);
    const path = (imgs as unknown as { storage_path: string }[] | null)?.[0]?.storage_path;
    if (path) productImage = `${SUPABASE_URL}/storage/v1/object/public/product-images/${path}`;
  }

  // Miembros registrados (con cuenta y correo), igual que en la web.
  const { data: members } = await db.from("customers").select("email, full_name")
    .not("email", "is", null).not("auth_user_id", "is", null);
  const lista = (members as unknown as { email: string; full_name: string }[]) ?? [];
  if (lista.length === 0) return { ok: false, error: "No hay miembros registrados con correo" };

  let sent = 0, failed = 0;
  for (const m of lista) {
    const r = await mandarCorreo("rewards_coupon", m.email, {
      name: m.full_name?.split(" ")[0] ?? "", code: cupon.code, type: cupon.type,
      discount_kind: cupon.discount_kind, discount_value: cupon.discount_value,
      product_name: productName, product_image: productImage,
    });
    if (r.ok) sent++; else failed++;
  }
  return { ok: sent > 0, sent, failed, error: sent === 0 ? "No se pudo enviar (revisa Resend/dominio)" : undefined };
}
