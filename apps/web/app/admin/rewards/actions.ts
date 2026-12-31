"use server";

// Envolturas de la web sobre @turkana/core/admin-rewards (la misma lógica que
// usa la caja de escritorio). Mandar el cupón por correo vive aquí: usa la
// llave de Resend, que no sale del servidor.
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendCouponEmail, type CouponEmailData } from "@/lib/coupon-email";
import * as rw from "@turkana/core/admin-rewards";

type Res = { ok: boolean; error?: string };

async function ctx() {
  const staff = await requireStaff();
  return { db: createAdminClient(), staffId: staff.id, role: staff.role };
}

export async function createCoupon(input: rw.CouponInput): Promise<Res> {
  const r = await rw.createCoupon(await ctx(), input);
  revalidatePath("/admin/rewards");
  return r;
}

export async function deleteCoupon(id: string): Promise<Res> {
  const r = await rw.deleteCoupon(await ctx(), id);
  revalidatePath("/admin/rewards");
  return r;
}

export async function toggleCoupon(id: string, active: boolean): Promise<Res> {
  const r = await rw.toggleCoupon(await ctx(), id, active);
  revalidatePath("/admin/rewards");
  return r;
}

export async function sendCouponToMembers(couponId: string): Promise<{ ok: boolean; sent?: number; failed?: number; error?: string }> {
  await requireStaff();
  const db = createAdminClient();

  const { data: c } = await db
    .from("coupons")
    .select("code, type, discount_kind, discount_value, product_id, products(name)")
    .eq("id", couponId)
    .maybeSingle();
  const coupon = c as unknown as {
    code: string; type: "order" | "product"; discount_kind: "percent" | "amount"; discount_value: number;
    product_id: string | null; products: { name: string } | { name: string }[] | null;
  } | null;
  if (!coupon) return { ok: false, error: "Cupón no encontrado" };

  // Foto del producto (misma que web/POS).
  let productImage: string | null = null;
  let productName: string | null = null;
  if (coupon.type === "product" && coupon.product_id) {
    const prod = Array.isArray(coupon.products) ? coupon.products[0] : coupon.products;
    productName = prod?.name ?? null;
    const { data: imgs } = await db.from("product_images").select("storage_path, position").eq("product_id", coupon.product_id).order("position").limit(1);
    const path = (imgs as unknown as { storage_path: string }[] | null)?.[0]?.storage_path;
    if (path) productImage = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/product-images/${path}`;
  }

  const data: CouponEmailData = {
    code: coupon.code, type: coupon.type, discountKind: coupon.discount_kind,
    discountValue: coupon.discount_value, productName, productImage,
  };

  // Miembros registrados (con cuenta y correo).
  const { data: members } = await db
    .from("customers")
    .select("email, full_name")
    .not("email", "is", null)
    .not("auth_user_id", "is", null);
  const list = (members as unknown as { email: string; full_name: string }[]) ?? [];
  if (list.length === 0) return { ok: false, error: "No hay miembros registrados con correo" };

  let sent = 0, failed = 0;
  for (const m of list) {
    const r = await sendCouponEmail(m.email, m.full_name?.split(" ")[0] ?? "", data);
    if (r.ok) sent++; else failed++;
  }
  return { ok: sent > 0, sent, failed, error: sent === 0 ? "No se pudo enviar (revisa Resend/dominio)" : undefined };
}
