// Turkana Rewards en el panel admin: cupones y miembros. Lo comparten la web y
// la caja de escritorio (coupons es is_staff() en la RLS). Mandar el cupón por
// correo a los miembros sigue en la web: la llave de Resend no sale del servidor.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { AdminCtx } from "./admin-catalogo";

type DB = SupabaseClient<Database>;
type Res = { ok: boolean; error?: string };

export type CouponRow = {
  id: string; code: string; type: "order" | "product"; discount_kind: "percent" | "amount";
  discount_value: number; active: boolean; product_id: string | null;
  products: { name: string } | { name: string }[] | null;
};
export type MemberRow = { id: string; full_name: string; email: string | null };
export type RewardProduct = { variantId: string; sku: string; name: string; priceCents: number };

export async function loadRewards(db: DB): Promise<{ coupons: CouponRow[]; members: MemberRow[]; products: RewardProduct[] }> {
  const [coupons, members, prods] = await Promise.all([
    db.from("coupons").select("id, code, type, discount_kind, discount_value, active, product_id, products(name)").order("created_at", { ascending: false }),
    db.from("customers").select("id, full_name, email").not("auth_user_id", "is", null).not("email", "is", null).order("created_at", { ascending: false }),
    db.from("products").select("id, name, sku, product_variants(price_cents, is_active)").eq("status", "active").is("deleted_at", null).order("name").limit(500),
  ]);
  if (coupons.error) throw new Error(coupons.error.message);

  type RawProd = { id: string; name: string; sku: string | null; product_variants: { price_cents: number; is_active: boolean }[] };
  const products = ((prods.data as unknown as RawProd[]) ?? []).map((p) => {
    const prices = (p.product_variants ?? []).filter((v) => v.is_active).map((v) => v.price_cents);
    return { variantId: p.id, sku: p.sku ?? "", name: p.name, priceCents: prices.length ? Math.min(...prices) : 0 };
  });
  return {
    coupons: (coupons.data as unknown as CouponRow[]) ?? [],
    members: (members.data as unknown as MemberRow[]) ?? [],
    products,
  };
}

function genCode(): string {
  const s = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c = "TKN-";
  for (let i = 0; i < 6; i++) c += s[Math.floor(Math.random() * s.length)];
  return c;
}

export type CouponInput = {
  code?: string;
  type: "order" | "product";
  discountKind: "percent" | "amount";
  discountValue: number;
  productId?: string;
  description?: string;
};

export async function createCoupon(ctx: AdminCtx, input: CouponInput): Promise<Res> {
  const value = input.discountKind === "percent" ? Math.round(input.discountValue) : Math.round(input.discountValue * 100);
  if (!value || value <= 0) return { ok: false, error: "Valor de descuento inválido" };
  if (input.discountKind === "percent" && value > 100) return { ok: false, error: "El porcentaje no puede superar 100" };
  if (input.type === "product" && !input.productId) return { ok: false, error: "Selecciona el producto del cupón" };

  const code = (input.code?.trim() || genCode()).toUpperCase();
  const { error } = await ctx.db.from("coupons").insert({
    code,
    type: input.type,
    discount_kind: input.discountKind,
    discount_value: value,
    product_id: input.type === "product" ? input.productId : null,
    description: input.description || null,
  });
  if (error) return { ok: false, error: error.code === "23505" ? "Ese código ya existe" : error.message };
  return { ok: true };
}

export async function deleteCoupon(ctx: AdminCtx, id: string): Promise<Res> {
  const { error } = await ctx.db.from("coupons").delete().eq("id", id);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function toggleCoupon(ctx: AdminCtx, id: string, active: boolean): Promise<Res> {
  const { error } = await ctx.db.from("coupons").update({ active }).eq("id", id);
  return error ? { ok: false, error: error.message } : { ok: true };
}
